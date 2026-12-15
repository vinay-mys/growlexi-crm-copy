import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { db, type Db, type Tx } from "@/server/db/client";
import { contacts, deals, organizations, type Organization } from "@/server/db/schema";
import { emitEvent } from "@/server/events/outbox";
import { AppError } from "@/server/api/errors";
import { actorId } from "@/server/auth/rbac";
import type { Principal } from "@/server/auth/types";
import type { OrganizationCreate, OrganizationListQuery, OrganizationUpdate } from "@/server/api/schemas";
import { isFreeMail, normDomain } from "@/lib/email";

type CreateInput = z.input<typeof OrganizationCreate>;

function cleanDomain(input: { domain?: string | null; website?: string | null }): string | null {
  const d = normDomain(input.domain) ?? normDomain(input.website);
  return d && !isFreeMail(d) ? d : null;
}

export const organizationService = {
  async list(q: z.infer<typeof OrganizationListQuery>) {
    const conds: SQL[] = [];
    if (q.q) conds.push(or(ilike(organizations.name, `%${q.q}%`), ilike(organizations.domain, `%${q.q}%`))!);
    if (q.stage) conds.push(eq(organizations.stage, q.stage));
    if (q.ownerId) conds.push(eq(organizations.ownerId, q.ownerId));
    const where = conds.length ? and(...conds) : undefined;
    const rows = await db
      .select({
        org: organizations,
        contactCount: sql<number>`(select count(*)::int from contacts c where c.organization_id = ${organizations.id})`,
        openDeals: sql<number>`(select count(*)::int from deals d where d.organization_id = ${organizations.id} and d.stage not in ('won','lost'))`,
        pipeline: sql<number>`(select coalesce(sum(d.amount),0)::float from deals d where d.organization_id = ${organizations.id} and d.stage not in ('won','lost'))`,
        lastMeetingAt: sql<string | null>`(select max(coalesce(m.recording_start, m.scheduled_start)) from meetings m where m.organization_id = ${organizations.id} and m.status = 'completed')`,
      })
      .from(organizations)
      .where(where)
      .orderBy(asc(organizations.name))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(organizations).where(where);
    return { rows, total: count };
  },

  async byId(id: string): Promise<Organization> {
    const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
    if (!row) throw AppError.notFound("Organization");
    return row;
  },

  async byDomain(tx: Db | Tx, domain: string): Promise<Organization | null> {
    const [row] = await tx.select().from(organizations).where(eq(organizations.domain, domain)).limit(1);
    return row ?? null;
  },

  async create(principal: Principal, input: CreateInput, tx?: Db | Tx): Promise<Organization> {
    const domain = cleanDomain(input);
    const run = async (t: Db | Tx) => {
      if (domain) {
        const existing = await this.byDomain(t, domain);
        if (existing) throw AppError.conflict(`An organization with domain ${domain} already exists`, { id: existing.id });
      }
      const [org] = await t
        .insert(organizations)
        .values({
          name: input.name,
          domain,
          website: input.website ?? (domain ? `https://${domain}` : null),
          industry: input.industry,
          employeeRange: input.employeeRange,
          annualRevenue: input.annualRevenue != null ? String(input.annualRevenue) : null,
          linkedinUrl: input.linkedinUrl,
          phone: input.phone,
          address: input.address,
          description: input.description,
          stage: input.stage ?? "prospect",
          stageSource: input.stage ? "crm" : null,
          source: input.source,
          tags: input.tags ?? [],
          ownerId: input.ownerId === undefined ? actorId(principal) : input.ownerId,
        })
        .returning();
      await emitEvent(t, "crm.organization.created", {
        organizationId: org.id,
        name: org.name,
        domain: org.domain,
        source: org.source,
        ownerId: org.ownerId,
      });
      return org;
    };
    return tx ? run(tx) : db.transaction(run);
  },

  async update(id: string, input: z.infer<typeof OrganizationUpdate>) {
    const before = await this.byId(id);
    const patch: Partial<typeof organizations.$inferInsert> = { updatedAt: new Date() };
    for (const k of ["name", "website", "industry", "employeeRange", "linkedinUrl", "phone", "address", "description", "stage", "source", "tags", "ownerId"] as const) {
      if (input[k] !== undefined) (patch as Record<string, unknown>)[k] = input[k];
    }
    if (input.stage !== undefined) patch.stageSource = "crm"; // the Meerkats pull never overrides it now
    if (input.annualRevenue !== undefined) patch.annualRevenue = String(input.annualRevenue);
    if (input.domain !== undefined || input.website !== undefined) {
      const d = cleanDomain({ domain: input.domain ?? before.domain, website: input.website ?? before.website });
      if (d && d !== before.domain) {
        const clash = await this.byDomain(db, d);
        if (clash && clash.id !== id) throw AppError.conflict(`Domain ${d} belongs to ${clash.name}`);
      }
      patch.domain = d;
    }
    return db.transaction(async (tx) => {
      const [org] = await tx.update(organizations).set(patch).where(eq(organizations.id, id)).returning();
      if (input.stage && input.stage !== before.stage) {
        await emitEvent(tx, "crm.organization.stage_changed", { organizationId: id, from: before.stage, to: input.stage });
      }
      return org;
    });
  },

  async remove(id: string) {
    await this.byId(id);
    await db.delete(organizations).where(eq(organizations.id, id));
    return { id };
  },

  /** Lightweight picker for selects. */
  /**
   * Picker options. Leaves out name-only prospects synced from Meerkats (no
   * domain, still "prospect", nothing linked): thousands of them would make
   * every picker unusable. They stay on the Organizations page; one shows up
   * here once it has a domain, moves stage, or gets a contact, deal or campaign.
   */
  options: () =>
    db
      .select({ id: organizations.id, name: organizations.name, domain: organizations.domain })
      .from(organizations)
      .where(
        sql`not (${organizations.externalSource} is not null and ${organizations.domain} is null and ${organizations.stage} = 'prospect')
          or exists (select 1 from contacts c where c.organization_id = ${organizations.id})
          or exists (select 1 from deals d where d.organization_id = ${organizations.id})
          or exists (select 1 from outbound_campaigns oc where oc.client_id = ${organizations.id})`,
      )
      .orderBy(asc(organizations.name)),

  related: async (id: string) => ({
    contacts: await db.select().from(contacts).where(eq(contacts.organizationId, id)).orderBy(asc(contacts.firstName)),
    deals: await db.select().from(deals).where(eq(deals.organizationId, id)).orderBy(desc(deals.updatedAt)),
  }),
};
