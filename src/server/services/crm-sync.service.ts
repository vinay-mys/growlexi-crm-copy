import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { db, type Db, type Tx } from "@/server/db/client";
import { contacts, deals, organizations, users, type Contact, type Deal, type DealStage, type Organization } from "@/server/db/schema";
import { emitEvent } from "@/server/events/outbox";
import type { Principal } from "@/server/auth/types";
import type { ExternalContactsPush, ExternalDealsPush, ExternalOrganizationsPush } from "@/server/api/schemas";
import { isFreeMail, normDomain, normEmail } from "@/lib/email";
import { organizationService } from "./organization.service";
import { contactService } from "./contact.service";
import { dealService } from "./deal.service";

/**
 * CRM sync — a Meerkats flow pushes organizations, contacts and deals from a
 * source system (Apollo first) through /api/v1/external/{organizations,contacts,deals}.
 *
 * Every row is upserted on its own, so one bad row never sinks the batch.
 * Organizations and contacts are FILL-ONLY on a match (a CRM edit always wins);
 * a synced deal's name, stage, amount and close date follow the source system.
 * New records go through the normal create paths, so they emit the usual
 * crm.<entity>.created events.
 */

type OrgsInput = z.infer<typeof ExternalOrganizationsPush>;
type ContactsInput = z.infer<typeof ExternalContactsPush>;
type DealsInput = z.infer<typeof ExternalDealsPush>;
type OrgRef = { externalId?: string; domain?: string | null; name?: string | null };
type ContactRef = { externalId?: string; email?: string };

export type SyncRowResult = { index: number; externalId?: string; id?: string; action: "created" | "updated" | "unchanged" | "failed"; error?: string };
export type SyncResult = { source: string; created: number; updated: number; unchanged: number; failed: number; results: SyncRowResult[] };

const blank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
const present = (v: unknown) => !blank(v);

/** Company domain, ignoring free-mail domains (gmail.com is nobody's company). */
function companyDomain(...inputs: (string | null | undefined)[]): string | null {
  for (const input of inputs) {
    const d = normDomain(input);
    if (d && !isFreeMail(d)) return d;
  }
  return null;
}

/** Copy each provided value onto `patch` only where the current record is empty. */
function fillBlanks<T extends Record<string, unknown>>(current: T, incoming: Partial<Record<keyof T, unknown>>): Partial<T> {
  const patch: Partial<T> = {};
  for (const [k, v] of Object.entries(incoming) as [keyof T, unknown][]) {
    if (present(v) && blank(current[k])) patch[k] = v as T[keyof T];
  }
  return patch;
}

function summarize(source: string, results: SyncRowResult[]): SyncResult {
  const count = (a: SyncRowResult["action"]) => results.filter((r) => r.action === a).length;
  return { source, created: count("created"), updated: count("updated"), unchanged: count("unchanged"), failed: count("failed"), results };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Owner emails → CRM user ids, looked up once per push. Unknown emails map to null. */
async function ownerResolver(emails: (string | null | undefined)[]) {
  const wanted = [...new Set(emails.map((e) => normEmail(e)).filter((e): e is string => !!e))];
  const map = new Map<string, string>();
  if (wanted.length) {
    const rows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.active, true), inArray(sql`lower(${users.email})`, wanted)));
    for (const r of rows) map.set(r.email.toLowerCase(), r.id);
  }
  return (email: string | null | undefined): string | null => {
    const e = normEmail(email);
    return e ? (map.get(e) ?? null) : null;
  };
}

async function orgByExternal(t: Db | Tx, source: string, externalId: string): Promise<Organization | null> {
  const [row] = await t
    .select()
    .from(organizations)
    .where(and(eq(organizations.externalSource, source), eq(organizations.externalId, externalId)))
    .limit(1);
  return row ?? null;
}

async function contactByExternal(t: Db | Tx, source: string, externalId: string): Promise<Contact | null> {
  const [row] = await t
    .select()
    .from(contacts)
    .where(and(eq(contacts.externalSource, source), eq(contacts.externalId, externalId)))
    .limit(1);
  return row ?? null;
}

async function dealByExternal(t: Db | Tx, source: string, externalId: string): Promise<Deal | null> {
  const [row] = await t
    .select()
    .from(deals)
    .where(and(eq(deals.externalSource, source), eq(deals.externalId, externalId)))
    .limit(1);
  return row ?? null;
}

/** Resolve an organization reference: external id → domain → exact name (case-insensitive). */
async function resolveOrg(t: Db | Tx, source: string, ref: OrgRef | undefined): Promise<string | null> {
  if (!ref) return null;
  if (ref.externalId) {
    const o = await orgByExternal(t, source, ref.externalId);
    if (o) return o.id;
  }
  const d = companyDomain(ref.domain);
  if (d) {
    const o = await organizationService.byDomain(t, d);
    if (o) return o.id;
  }
  if (ref.name) {
    const [o] = await t
      .select({ id: organizations.id })
      .from(organizations)
      .where(sql`lower(${organizations.name}) = ${ref.name.trim().toLowerCase()}`)
      .limit(1);
    if (o) return o.id;
  }
  return null;
}

/** Resolve a contact reference: external id → email. */
async function resolveContact(t: Db | Tx, source: string, ref: ContactRef | undefined): Promise<string | null> {
  if (!ref) return null;
  if (ref.externalId) {
    const c = await contactByExternal(t, source, ref.externalId);
    if (c) return c.id;
  }
  if (ref.email) return (await contactService.byEmail(t, ref.email))?.id ?? null;
  return null;
}

export const crmSyncService = {
  async pushOrganizations(principal: Principal, input: OrgsInput): Promise<SyncResult> {
    const { source } = input;
    const owner = await ownerResolver(input.organizations.map((o) => o.ownerEmail));
    const results: SyncRowResult[] = [];

    for (const [index, row] of input.organizations.entries()) {
      try {
        const result = await db.transaction(async (tx): Promise<SyncRowResult> => {
          const domain = companyDomain(row.domain, row.website);
          const existing =
            (row.externalId ? await orgByExternal(tx, source, row.externalId) : null) ??
            (domain ? await organizationService.byDomain(tx, domain) : null);

          if (!existing) {
            const org = await organizationService.create(
              principal,
              {
                name: row.name,
                domain: domain ?? undefined,
                website: row.website ?? undefined,
                industry: row.industry ?? undefined,
                employeeRange: row.employeeRange ?? undefined,
                annualRevenue: row.annualRevenue ?? undefined,
                linkedinUrl: row.linkedinUrl ?? undefined,
                phone: row.phone ?? undefined,
                address: row.address,
                description: row.description ?? undefined,
                source,
                tags: row.tags ?? [],
                ownerId: owner(row.ownerEmail),
              },
              tx,
            );
            if (row.externalId) {
              await tx.update(organizations).set({ externalSource: source, externalId: row.externalId }).where(eq(organizations.id, org.id));
            }
            return { index, externalId: row.externalId, id: org.id, action: "created" };
          }

          const patch = fillBlanks(existing, {
            domain,
            website: row.website,
            industry: row.industry,
            employeeRange: row.employeeRange,
            annualRevenue: row.annualRevenue != null ? String(row.annualRevenue) : null,
            linkedinUrl: row.linkedinUrl,
            phone: row.phone,
            address: row.address && Object.values(row.address).some(present) ? row.address : null,
            description: row.description,
            tags: row.tags,
            ownerId: owner(row.ownerEmail),
          }) as Partial<typeof organizations.$inferInsert>;
          if (row.externalId && !existing.externalId) Object.assign(patch, { externalSource: source, externalId: row.externalId });
          if (!Object.keys(patch).length) return { index, externalId: row.externalId, id: existing.id, action: "unchanged" };
          await tx.update(organizations).set({ ...patch, updatedAt: new Date() }).where(eq(organizations.id, existing.id));
          return { index, externalId: row.externalId, id: existing.id, action: "updated" };
        });
        results.push(result);
      } catch (e) {
        results.push({ index, externalId: row.externalId, action: "failed", error: errorText(e) });
      }
    }
    return summarize(source, results);
  },

  async pushContacts(principal: Principal, input: ContactsInput): Promise<SyncResult> {
    const { source } = input;
    const owner = await ownerResolver(input.contacts.map((c) => c.ownerEmail));
    const results: SyncRowResult[] = [];

    for (const [index, row] of input.contacts.entries()) {
      if (!row.email && !row.externalId) {
        results.push({ index, action: "failed", error: "A contact needs an email or an externalId" });
        continue;
      }
      try {
        const result = await db.transaction(async (tx): Promise<SyncRowResult> => {
          const existing =
            (row.externalId ? await contactByExternal(tx, source, row.externalId) : null) ??
            (row.email ? await contactService.byEmail(tx, row.email) : null);
          const organizationId = await resolveOrg(tx, source, row.organization);

          if (!existing) {
            const c = await contactService.create(
              principal,
              {
                firstName: row.firstName ?? "",
                lastName: row.lastName ?? "",
                email: row.email,
                // undefined (not null) lets create() fall back to the email's company domain
                organizationId: organizationId ?? undefined,
                title: row.title ?? undefined,
                phone: row.phone ?? undefined,
                linkedinUrl: row.linkedinUrl ?? undefined,
                status: row.status ?? "lead",
                source,
                tags: row.tags ?? [],
                ownerId: owner(row.ownerEmail),
              },
              tx,
            );
            if (row.externalId) {
              await tx.update(contacts).set({ externalSource: source, externalId: row.externalId }).where(eq(contacts.id, c.id));
            }
            return { index, externalId: row.externalId, id: c.id, action: "created" };
          }

          const patch = fillBlanks(existing, {
            firstName: row.firstName,
            lastName: row.lastName,
            email: row.email,
            organizationId,
            title: row.title,
            phone: row.phone,
            linkedinUrl: row.linkedinUrl,
            tags: row.tags,
            ownerId: owner(row.ownerEmail),
          }) as Partial<typeof contacts.$inferInsert>;
          // never take an email another contact already owns (primary or alias)
          if (patch.email) {
            const clash = await contactService.byEmail(tx, patch.email);
            if (clash && clash.id !== existing.id) delete patch.email;
          }
          if (row.externalId && !existing.externalId) Object.assign(patch, { externalSource: source, externalId: row.externalId });
          if (!Object.keys(patch).length) return { index, externalId: row.externalId, id: existing.id, action: "unchanged" };
          await tx.update(contacts).set({ ...patch, updatedAt: new Date() }).where(eq(contacts.id, existing.id));
          return { index, externalId: row.externalId, id: existing.id, action: "updated" };
        });
        results.push(result);
      } catch (e) {
        results.push({ index, externalId: row.externalId, action: "failed", error: errorText(e) });
      }
    }
    return summarize(source, results);
  },

  async pushDeals(principal: Principal, input: DealsInput): Promise<SyncResult> {
    const { source } = input;
    const owner = await ownerResolver(input.deals.map((d) => d.ownerEmail));
    const results: SyncRowResult[] = [];

    for (const [index, row] of input.deals.entries()) {
      try {
        const existing = await dealByExternal(db, source, row.externalId);
        const organizationId = await resolveOrg(db, source, row.organization);
        const primaryContactId = await resolveContact(db, source, row.primaryContact);

        if (!existing) {
          const stage: DealStage = row.stage ?? "discovery";
          const closing = stage === "won" || stage === "lost";
          // no org given → take the primary contact's organization
          let orgId = organizationId;
          if (!orgId && primaryContactId) {
            const [c] = await db.select({ org: contacts.organizationId }).from(contacts).where(eq(contacts.id, primaryContactId)).limit(1);
            orgId = c?.org ?? null;
          }
          const d = await db.transaction(async (tx) => {
            const [created] = await tx
              .insert(deals)
              .values({
                name: row.name,
                organizationId: orgId,
                primaryContactId,
                stage,
                amount: row.amount != null ? String(row.amount) : null,
                currency: (row.currency ?? "USD").toUpperCase(),
                probability: row.probability ?? null,
                expectedCloseDate: row.expectedCloseDate ?? null,
                closedAt: closing ? new Date() : null,
                lostReason: stage === "lost" ? (row.lostReason ?? `Marked lost in ${source}`) : null,
                description: row.description ?? null,
                tags: row.tags ?? [],
                ownerId: owner(row.ownerEmail),
                externalSource: source,
                externalId: row.externalId,
              })
              .returning();
            await emitEvent(tx, "crm.deal.created", {
              dealId: created.id,
              name: created.name,
              stage: created.stage,
              amount: created.amount == null ? null : Number(created.amount),
              currency: created.currency,
              organizationId: created.organizationId,
              ownerId: created.ownerId,
            });
            return created;
          });
          results.push({ index, externalId: row.externalId, id: d.id, action: "created" });
          continue;
        }

        // source-owned fields: follow the source system
        const patch: Partial<typeof deals.$inferInsert> = {};
        if (row.name !== existing.name) patch.name = row.name;
        if (row.amount !== undefined) {
          const amount = row.amount == null ? null : String(row.amount);
          if (amount !== existing.amount && Number(amount) !== Number(existing.amount)) patch.amount = amount;
        }
        if (row.currency && row.currency.toUpperCase() !== existing.currency) patch.currency = row.currency.toUpperCase();
        if (row.probability !== undefined && row.probability !== existing.probability) patch.probability = row.probability;
        if (row.expectedCloseDate !== undefined && row.expectedCloseDate !== existing.expectedCloseDate) patch.expectedCloseDate = row.expectedCloseDate;
        // CRM-owned links and notes: fill-only
        Object.assign(
          patch,
          fillBlanks(existing, {
            organizationId,
            primaryContactId,
            description: row.description,
            tags: row.tags,
            ownerId: owner(row.ownerEmail),
          }),
        );

        const stageChanged = !!row.stage && row.stage !== existing.stage;
        if (!stageChanged && !Object.keys(patch).length) {
          results.push({ index, externalId: row.externalId, id: existing.id, action: "unchanged" });
          continue;
        }
        if (stageChanged) {
          await dealService.changeStage(
            existing.id,
            { stage: row.stage!, lostReason: row.lostReason ?? existing.lostReason ?? `Marked lost in ${source}` },
            { ...patch, updatedAt: new Date() },
          );
        } else {
          await db.update(deals).set({ ...patch, updatedAt: new Date() }).where(eq(deals.id, existing.id));
        }
        results.push({ index, externalId: row.externalId, id: existing.id, action: "updated" });
      } catch (e) {
        results.push({ index, externalId: row.externalId, action: "failed", error: errorText(e) });
      }
    }
    return summarize(source, results);
  },
};
