import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  meerkatsPullRuns,
  outboundCampaignWindows,
  outboundPlatformWindows,
  organizations,
  outboundCampaignDaily,
  outboundCampaigns,
  outboundCampaignTotals,
} from "@/server/db/schema";
import { otterMetrics } from "@/server/otter/metrics";
import { type InboxLabelCount, outboundService } from "./outbound.service";

/**
 * Meerkats → CRM pull, using only the project API key.
 *
 * Meerkats' public API has no record-level reads: the only data route is
 * POST /metrics/query, which returns grouped totals. So this pulls what totals
 * can give:
 *   - organizations: company names from Apollo (contacts' organizations) and
 *     Master Inbox (prospects' companies). Name only; no domain or contacts.
 *     Apollo is read in date slices (custom ranges) so no company is lost to
 *     the 5,000-row cap, and each company's stage follows the most advanced
 *     Apollo contact stage (Acquired → customer, Activated/Replied → engaged),
 *     except where a person set the stage in the CRM.
 *   - outbound campaigns: lifetime sent / delivered / replies / positive per
 *     campaign for EmailBison and Instantly, plus Master Inbox's other senders.
 *     Each pull stores the totals and adds the change since the previous pull
 *     to that day's outbound_campaign_daily row, so daily history builds up.
 * Pulled records emit no crm.* events: they came from Meerkats, and a first
 * pull creates thousands of them.
 */

const ROW_LIMIT = 5_000; // Meerkats returns at most 5,000 rows per metrics query
const SCHEDULE_MIN_GAP_MS = 60 * 60 * 1000; // a scheduled pull skips if one ran in the last hour
const STALE_RUN_MS = 15 * 60 * 1000; // a "running" row older than this is treated as dead

type Row = Record<string, string | number | null | undefined>;
type Part = Record<string, number | boolean | string>;

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const text = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());
const today = () => new Date().toISOString().slice(0, 10);
const chunks = <T>(xs: T[], n = 500) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function query(metrics: string[], groupBy: string[], orderBy?: string[], dateRange?: string): Promise<Row[]> {
  const res = (await otterMetrics.query({ metrics, groupBy, orderBy, dateRange, limit: ROW_LIMIT })) as { rows?: Row[] };
  return res.rows ?? [];
}

/**
 * Up to 2× the row cap for one measure grouped by one dimension: Meerkats only
 * sorts by measures, so take the top rows by the measure and the bottom rows,
 * and merge them. `truncated` when both ends are full and don't overlap.
 */
async function queryBothEnds(metric: string, dim: string): Promise<{ rows: Row[]; truncated: boolean }> {
  const [top, bottom] = await Promise.all([query([metric], [dim], [metric]), query([metric], [dim], [`-${metric}`])]);
  const seen = new Map<string, Row>();
  for (const r of [...top, ...bottom]) seen.set(text(r[dim]), r);
  const truncated = top.length >= ROW_LIMIT && bottom.length >= ROW_LIMIT && seen.size >= top.length + bottom.length;
  return { rows: [...seen.values()], truncated };
}

// ── Apollo companies and stages, in date slices ─────────────────────────────
const APOLLO_FROM = "2000-01-01";
const MAX_SLICE_QUERIES = 150;
/** Apollo contact stage → CRM organization stage; anything else stays "prospect". */
const APOLLO_STAGE: Record<string, "customer" | "engaged"> = {
  acquired: "customer",
  activated: "engaged",
  replied: "engaged",
  interested: "engaged",
  "meeting booked": "engaged",
};
const STAGE_RANK = { prospect: 0, engaged: 1, customer: 2 } as const;

const dayNum = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;
const dayStr = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

/**
 * Apollo contacts by company and stage, complete: a range that fills the row
 * cap is split in half until each slice fits (down to one day). `truncated`
 * when a single day still fills it or the query budget runs out.
 */
async function apolloCompanyStages() {
  const companies = new Map<string, { name: string; stages: Map<string, number> }>();
  const stack: Array<[number, number]> = [[dayNum(APOLLO_FROM), dayNum(today())]];
  let queries = 0;
  let truncated = false;
  while (stack.length) {
    if (queries >= MAX_SLICE_QUERIES) {
      truncated = true;
      break;
    }
    const [from, to] = stack.pop()!;
    const slice = async (order: string) => {
      queries++;
      const res = (await otterMetrics.query({
        metrics: ["apollo_new_contacts"],
        groupBy: ["organization_name", "stage_name"],
        orderBy: [order],
        startDate: dayStr(from),
        endDate: dayStr(to),
        limit: ROW_LIMIT,
      })) as { rows?: Row[] };
      return res.rows ?? [];
    };
    let rows = await slice("-apollo_new_contacts");
    if (rows.length >= ROW_LIMIT && from < to) {
      const mid = Math.floor((from + to) / 2);
      stack.push([from, mid], [mid + 1, to]);
      continue;
    }
    if (rows.length >= ROW_LIMIT) {
      // One day can't be split further (the dates are daily snapshots, and a bulk
      // import day holds ~30k contacts): read it from both ends of the sort order.
      const pairs = new Map(rows.map((r) => [`${text(r.organization_name)}|${text(r.stage_name)}`, r]));
      for (const r of await slice("apollo_new_contacts")) pairs.set(`${text(r.organization_name)}|${text(r.stage_name)}`, r);
      if (pairs.size >= 2 * ROW_LIMIT) truncated = true;
      rows = [...pairs.values()];
    }
    for (const r of rows) {
      const name = text(r.organization_name).replace(/\s+/g, " ").slice(0, 200);
      if (!usableCompany(name)) continue;
      const key = name.toLowerCase();
      const c = companies.get(key) ?? { name, stages: new Map<string, number>() };
      const stage = text(r.stage_name).toLowerCase();
      c.stages.set(stage, (c.stages.get(stage) ?? 0) + num(r.apollo_new_contacts));
      companies.set(key, c);
    }
  }
  return { companies, queries, truncated };
}

/** A company name worth a record: has a letter, isn't a placeholder. */
function usableCompany(name: string) {
  return name.length >= 2 && /\p{L}/u.test(name) && !/^(n\/?a|none|null|unknown|-+)$/i.test(name);
}

// ── organizations ───────────────────────────────────────────────────────────
async function pullOrganizations(): Promise<Part> {
  const [apolloRes, masterinboxRes] = await Promise.all([apolloCompanyStages(), queryBothEnds("masterinbox_prospects_added", "company_name")]);
  const masterinbox = masterinboxRes.rows;

  // lowercased name → first source that named it (Apollo first)
  const wanted = new Map<string, { name: string; source: string }>();
  const add = (raw: unknown, source: string) => {
    const name = text(raw).replace(/\s+/g, " ").slice(0, 200);
    if (!usableCompany(name)) return;
    const key = name.toLowerCase();
    if (!wanted.has(key)) wanted.set(key, { name, source });
  };
  apolloRes.companies.forEach((c) => add(c.name, "apollo"));
  masterinbox.forEach((r) => add(r.company_name, "masterinbox"));

  const existing = new Set(
    (await db.select({ n: sql<string>`lower(${organizations.name})` }).from(organizations)).map((r) => r.n),
  );
  const fresh = [...wanted.entries()].filter(([key]) => !existing.has(key));

  let created = 0;
  for (const batch of chunks(fresh)) {
    const saved = await db
      .insert(organizations)
      .values(batch.map(([key, o]) => ({ name: o.name, source: o.source, externalSource: o.source, externalId: key })))
      .onConflictDoNothing()
      .returning({ id: organizations.id });
    created += saved.length;
  }

  const stages = await applyApolloStages(apolloRes.companies, apolloRes.truncated);

  return {
    apolloCompanies: apolloRes.companies.size,
    apolloQueries: apolloRes.queries,
    masterinboxRows: masterinbox.length,
    truncated: apolloRes.truncated || masterinboxRes.truncated,
    companies: wanted.size,
    created,
    alreadyThere: wanted.size - fresh.length,
    ...stages,
  };
}

/**
 * Each Apollo company's CRM stage = its most advanced contact stage. Only
 * touches stages the pull set before or nobody has set (still the default
 * "prospect"); a stage a person chose in the CRM is never overridden.
 * Pulled changes emit no crm.organization.stage_changed events.
 */
async function applyApolloStages(companies: Map<string, { stages: Map<string, number> }>, truncated: boolean): Promise<Part> {
  const targets: Array<{ k: string; stage: "customer" | "engaged" }> = [];
  for (const [k, c] of companies) {
    let best: "prospect" | "engaged" | "customer" = "prospect";
    for (const s of c.stages.keys()) {
      const mapped = APOLLO_STAGE[s];
      if (mapped && STAGE_RANK[mapped] > STAGE_RANK[best]) best = mapped;
    }
    if (best !== "prospect") targets.push({ k, stage: best });
  }
  const set = await db.execute(sql`
    update organizations o set stage = v.stage::org_stage, stage_source = 'apollo', updated_at = now()
    from json_to_recordset(${JSON.stringify(targets)}::json) as v(k text, stage text)
    where lower(o.name) = v.k
      and (o.stage_source = 'apollo' or (o.stage_source is null and o.stage = 'prospect'))
      and o.stage <> v.stage::org_stage`);
  // A company whose contacts all fell back (e.g. no longer Activated) returns to prospect,
  // but only when the read was complete.
  const reset = truncated
    ? { rowCount: 0 }
    : await db.execute(sql`
        update organizations o set stage = 'prospect', updated_at = now()
        where o.stage_source = 'apollo' and o.stage <> 'prospect'
          and lower(o.name) not in (select v.k from json_to_recordset(${JSON.stringify(targets)}::json) as v(k text))`);
  return {
    stageCustomer: targets.filter((t) => t.stage === "customer").length,
    stageEngaged: targets.filter((t) => t.stage === "engaged").length,
    stagesChanged: (set as { rowCount?: number }).rowCount ?? 0,
    stagesReset: (reset as { rowCount?: number }).rowCount ?? 0,
  };
}

// ── outbound campaigns ──────────────────────────────────────────────────────
type Totals = { sent: number; delivered: number; replies: number; positive: number };
type Campaign = { platform: string; name: string; status: string | null; t: Totals };

async function pullCampaigns(): Promise<Part> {
  const [eb, inst, mi] = await Promise.all([
    query(
      ["emailbison_emails_sent", "emailbison_bounces", "emailbison_campaign_replies", "emailbison_interested_leads"],
      ["campaign_name", "status"],
    ),
    query(["instantly_campaign_lifetime_sent", "instantly_bounces"], ["campaign_name", "status"]),
    query(["masterinbox_replies_logged", "masterinbox_positive_replies"], ["campaign_name", "campaign_source"]),
  ]);

  const camps = new Map<string, Campaign>();
  const get = (platform: string, rawName: unknown, status?: unknown) => {
    const name = text(rawName).slice(0, 300);
    if (!name) return null;
    const key = `${platform}\u0000${name}`;
    let c = camps.get(key);
    if (!c) {
      c = { platform, name, status: null, t: { sent: 0, delivered: 0, replies: 0, positive: 0 } };
      camps.set(key, c);
    }
    if (status != null && text(status)) c.status = text(status);
    return c;
  };

  // EmailBison: its own sent, bounces, replies and interested leads
  for (const r of eb) {
    const c = get("emailbison", r.campaign_name, r.status);
    if (!c) continue;
    const sent = num(r.emailbison_emails_sent);
    c.t.sent += sent;
    c.t.delivered += Math.max(sent - num(r.emailbison_bounces), 0);
    c.t.replies += num(r.emailbison_campaign_replies);
    c.t.positive += num(r.emailbison_interested_leads);
  }
  // Instantly: sent and bounces (it reports replies only as an account total)
  for (const r of inst) {
    const c = get("instantly", r.campaign_name, r.status);
    if (!c) continue;
    const sent = num(r.instantly_campaign_lifetime_sent);
    c.t.sent += sent;
    c.t.delivered += Math.max(sent - num(r.instantly_bounces), 0);
  }
  // Master Inbox: replies per campaign, labelled by the sender they came through.
  // Instantly campaigns take their replies from here; EmailBison campaigns keep
  // EmailBison's own unless EmailBison doesn't know the campaign; mailbox senders
  // (google, outlook, custom) become Master Inbox campaigns.
  const ebNames = new Set([...camps.values()].filter((c) => c.platform === "emailbison").map((c) => c.name));
  for (const r of mi) {
    const source = text(r.campaign_source).toLowerCase();
    const name = text(r.campaign_name);
    if (source === "emailbison" && ebNames.has(name)) continue;
    const platform = source === "instantly" || source === "emailbison" ? source : "masterinbox";
    const c = get(platform, name);
    if (!c) continue;
    c.t.replies += num(r.masterinbox_replies_logged);
    c.t.positive += num(r.masterinbox_positive_replies);
  }

  const list = [...camps.values()];
  const day = today();
  let created = 0;
  let changed = 0;

  await db.transaction(async (tx) => {
    const before = new Set(
      (
        await tx
          .select({ platform: outboundCampaigns.platform, externalId: outboundCampaigns.externalId })
          .from(outboundCampaigns)
      ).map((c) => `${c.platform}\u0000${c.externalId}`),
    );
    const ids = new Map<string, string>();
    for (const batch of chunks(list)) {
      const saved = await tx
        .insert(outboundCampaigns)
        .values(batch.map((c) => ({ platform: c.platform, externalId: c.name, name: c.name, status: c.status })))
        .onConflictDoUpdate({
          target: [outboundCampaigns.platform, outboundCampaigns.externalId],
          set: { status: sql`coalesce(excluded.status, ${outboundCampaigns.status})`, updatedAt: new Date() },
        })
        .returning({ id: outboundCampaigns.id, platform: outboundCampaigns.platform, externalId: outboundCampaigns.externalId });
      saved.forEach((s) => ids.set(`${s.platform}\u0000${s.externalId}`, s.id));
    }
    created = list.filter((c) => !before.has(`${c.platform}\u0000${c.name}`)).length;

    const prev = new Map<string, Totals>();
    for (const batch of chunks([...ids.values()])) {
      const rows = await tx.select().from(outboundCampaignTotals).where(inArray(outboundCampaignTotals.campaignId, batch));
      rows.forEach((r) =>
        prev.set(r.campaignId, { sent: r.sent, delivered: r.delivered, replies: r.replies, positive: r.positiveReplies }),
      );
    }

    const totals: (typeof outboundCampaignTotals.$inferInsert)[] = [];
    const daily: (typeof outboundCampaignDaily.$inferInsert)[] = [];
    for (const c of list) {
      const id = ids.get(`${c.platform}\u0000${c.name}`);
      if (!id) continue;
      totals.push({ campaignId: id, sent: c.t.sent, delivered: c.t.delivered, replies: c.t.replies, positiveReplies: c.t.positive, syncedAt: new Date() });
      const p = prev.get(id);
      if (!p) continue; // first sight is the baseline; history starts with the next pull
      const d = {
        sent: Math.max(c.t.sent - p.sent, 0),
        delivered: Math.max(c.t.delivered - p.delivered, 0),
        replies: Math.max(c.t.replies - p.replies, 0),
        positive: Math.max(c.t.positive - p.positive, 0),
      };
      if (d.sent || d.delivered || d.replies || d.positive) {
        changed++;
        daily.push({ campaignId: id, day, sent: d.sent, delivered: d.delivered, replies: d.replies, positiveReplies: d.positive });
      }
    }

    for (const batch of chunks(totals)) {
      await tx
        .insert(outboundCampaignTotals)
        .values(batch)
        .onConflictDoUpdate({
          target: outboundCampaignTotals.campaignId,
          set: {
            sent: sql`excluded.sent`,
            delivered: sql`excluded.delivered`,
            replies: sql`excluded.replies`,
            positiveReplies: sql`excluded.positive_replies`,
            syncedAt: sql`excluded.synced_at`,
          },
        });
    }
    for (const batch of chunks(daily)) {
      await tx
        .insert(outboundCampaignDaily)
        .values(batch)
        .onConflictDoUpdate({
          target: [outboundCampaignDaily.campaignId, outboundCampaignDaily.day],
          set: {
            sent: sql`${outboundCampaignDaily.sent} + excluded.sent`,
            delivered: sql`${outboundCampaignDaily.delivered} + excluded.delivered`,
            replies: sql`${outboundCampaignDaily.replies} + excluded.replies`,
            positiveReplies: sql`${outboundCampaignDaily.positiveReplies} + excluded.positive_replies`,
          },
        });
    }
  });

  const detected = await outboundService.detect();
  return {
    emailbisonRows: eb.length,
    instantlyRows: inst.length,
    masterinboxRows: mi.length,
    truncated: [eb, inst, mi].some((r) => r.length >= ROW_LIMIT),
    campaigns: list.length,
    created,
    changedSinceLastPull: changed,
    newDeclineAlerts: detected.performanceDecline,
  };
}

// ── Master Inbox reply labels → Action Centre ───────────────────────────────
async function pullInboxLabels(): Promise<Part> {
  const metric = "masterinbox_labelled_prospects";
  const dims = ["label_name", "campaign_source"];
  const [last7, last30, all] = await Promise.all([query([metric], dims, undefined, "last_7_days"), query([metric], dims, undefined, "last_30_days"), query([metric], dims)]);
  const key = (r: Row) => `${text(r.label_name)}|${text(r.campaign_source) || "unknown"}`;
  const counts = new Map<string, InboxLabelCount>();
  const at = (r: Row) => {
    const k = key(r);
    if (!counts.has(k)) counts.set(k, { label: text(r.label_name), inbox: text(r.campaign_source) || "unknown", last7: 0, last30: 0, total: 0 });
    return counts.get(k)!;
  };
  last7.forEach((r) => (at(r).last7 = num(r[metric])));
  last30.forEach((r) => (at(r).last30 = num(r[metric])));
  all.forEach((r) => (at(r).total = num(r[metric])));
  const res = await outboundService.syncInboxLabels([...counts.values()]);
  return { labelRows: all.length, openItems: res.open, newItems: res.created, autoResolved: res.autoResolved };
}

// ── date ranges (7d · 30d · 90d) ────────────────────────────────────────────
// Meerkats filters by its preset ranges only. Master Inbox's reply log carries
// dates per campaign; for sending, only Instantly reports by date.
const WINDOWS = [
  { window: "7d", range: "last_7_days" },
  { window: "30d", range: "last_30_days" },
  { window: "90d", range: "last_90_days" },
] as const;

async function pullWindows(): Promise<Part> {
  const out: Part = {};
  for (const { window, range } of WINDOWS) {
    const [mi, inst] = await Promise.all([
      query(["masterinbox_replies_logged", "masterinbox_positive_replies"], ["campaign_name", "campaign_source"], undefined, range),
      query(["instantly_emails_sent"], [], undefined, range),
    ]);

    // campaign (platform, name) → replies; same platform mapping as the lifetime pull
    const per = new Map<string, { platform: string; name: string; replies: number; positive: number }>();
    for (const r of mi) {
      const name = text(r.campaign_name).slice(0, 300);
      if (!name) continue;
      const source = text(r.campaign_source).toLowerCase();
      const platform = source === "instantly" || source === "emailbison" ? source : "masterinbox";
      const key = `${platform}\u0000${name}`;
      const c = per.get(key) ?? { platform, name, replies: 0, positive: 0 };
      c.replies += num(r.masterinbox_replies_logged);
      c.positive += num(r.masterinbox_positive_replies);
      per.set(key, c);
    }
    const list = [...per.values()];

    await db.transaction(async (tx) => {
      const ids = new Map<string, string>();
      for (const batch of chunks(list)) {
        await tx
          .insert(outboundCampaigns)
          .values(batch.map((c) => ({ platform: c.platform, externalId: c.name, name: c.name })))
          .onConflictDoNothing({ target: [outboundCampaigns.platform, outboundCampaigns.externalId] });
        const found = await tx
          .select({ id: outboundCampaigns.id, platform: outboundCampaigns.platform, externalId: outboundCampaigns.externalId })
          .from(outboundCampaigns)
          .where(inArray(outboundCampaigns.externalId, [...new Set(batch.map((c) => c.name))]));
        found.forEach((f) => ids.set(`${f.platform}\u0000${f.externalId}`, f.id));
      }
      await tx.delete(outboundCampaignWindows).where(eq(outboundCampaignWindows.window, window));
      const rows = list
        .map((c) => ({ campaignId: ids.get(`${c.platform}\u0000${c.name}`), window, replies: c.replies, positiveReplies: c.positive }))
        .filter((r): r is typeof r & { campaignId: string } => Boolean(r.campaignId));
      for (const batch of chunks(rows)) await tx.insert(outboundCampaignWindows).values(batch);
      await tx
        .insert(outboundPlatformWindows)
        .values({ platform: "instantly", window, sent: num(inst[0]?.instantly_emails_sent), syncedAt: new Date() })
        .onConflictDoUpdate({
          target: [outboundPlatformWindows.platform, outboundPlatformWindows.window],
          set: { sent: sql`excluded.sent`, syncedAt: sql`excluded.synced_at` },
        });
      out[`${window}Campaigns`] = rows.length;
      out[`${window}Replies`] = rows.reduce((a, r) => a + r.replies, 0);
      out[`${window}InstantlySent`] = num(inst[0]?.instantly_emails_sent);
    });
  }
  return out;
}

// ── runs ────────────────────────────────────────────────────────────────────
export const meerkatsPullService = {
  /** One pull. A scheduled pull skips when another ran in the last hour; any pull skips while one is running. */
  async run(trigger: "schedule" | "manual") {
    const now = Date.now();
    const [busy] = await db
      .select({ id: meerkatsPullRuns.id })
      .from(meerkatsPullRuns)
      .where(and(eq(meerkatsPullRuns.status, "running"), gt(meerkatsPullRuns.startedAt, new Date(now - STALE_RUN_MS))))
      .limit(1);
    if (busy) return { skipped: "a pull is already running", runId: busy.id };
    if (trigger === "schedule") {
      const [recent] = await db
        .select({ id: meerkatsPullRuns.id })
        .from(meerkatsPullRuns)
        .where(and(eq(meerkatsPullRuns.status, "ok"), gt(meerkatsPullRuns.startedAt, new Date(now - SCHEDULE_MIN_GAP_MS))))
        .limit(1);
      if (recent) return { skipped: "pulled within the last hour", runId: recent.id };
    }

    const [run] = await db.insert(meerkatsPullRuns).values({ trigger }).returning({ id: meerkatsPullRuns.id });
    const stats: Record<string, Part> = {};
    const errors: string[] = [];
    for (const [part, fn] of [
      ["organizations", pullOrganizations],
      ["campaigns", pullCampaigns],
      ["windows", pullWindows],
      ["inboxLabels", pullInboxLabels],
    ] as const) {
      try {
        stats[part] = await fn();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        stats[part] = { error: message };
        errors.push(`${part}: ${message}`);
      }
    }
    const status = errors.length ? "failed" : "ok";
    await db
      .update(meerkatsPullRuns)
      .set({ status, stats, error: errors.join("; ") || null, finishedAt: new Date() })
      .where(eq(meerkatsPullRuns.id, run.id));
    return { runId: run.id, status, stats, error: errors.join("; ") || null };
  },

  async recentRuns(limit = 10) {
    return db.select().from(meerkatsPullRuns).orderBy(desc(meerkatsPullRuns.startedAt)).limit(limit);
  },
};
