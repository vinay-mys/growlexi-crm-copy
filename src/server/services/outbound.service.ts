import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/server/db/client";
import { actionItems, organizations, outboundCampaignDaily, outboundCampaigns, outboundLeads, outboundReplies } from "@/server/db/schema";
import { emitEvent } from "@/server/events/outbox";
import { AppError } from "@/server/api/errors";
import { actorId } from "@/server/auth/rbac";
import type { Principal } from "@/server/auth/types";
import { otterChat } from "@/server/otter/chat";
import type {
  ActionInvestigate,
  ActionListQuery,
  OutboundCampaignsPush,
  OutboundLeadsPush,
  OutboundQuery,
  OutboundRepliesPush,
} from "@/server/api/schemas";

/**
 * Outbound (agency view) — campaigns across clients and sending platforms,
 * plus the Action Centre's exception queue.
 *
 * Data arrives from Meerkats flows via /api/v1/external/outbound/*; every
 * push re-runs detection, so the Action Centre is current as soon as the
 * platforms sync. Detection is idempotent: each exception has a dedupe key,
 * re-detection refreshes an OPEN item and never reopens one a person
 * resolved or dismissed.
 */

// ── detection thresholds ─────────────────────────────────────────────────────
const AWAITING_LOOKBACK_DAYS = 30; // older unanswered positives are stale, not actionable
const DUPLICATE_WINDOW_DAYS = 30; // same prospect in 2+ campaigns within this window
const DECLINE_MIN_DELIVERED = 100; // per 7-day window, both windows
const DECLINE_RATIO = 0.6; // flag when this week's reply rate ≤ 60% of last week's
/**
 * Master Inbox reply labels that mean "a person needs to reply". Meerkats gives
 * label counts per inbox (no names or emails), so each becomes one Action
 * Centre item per label and inbox per ISO week, counting the last 7 days.
 */
export const INBOX_LABELS: Array<{ label: string; priority: "high" | "medium"; action: string }> = [
  {
    label: "Human in the loop",
    priority: "high",
    action: "Open Master Inbox, filter by the “Human in the loop” label and reply to each conversation: these need a person, not automation. Relabel each once answered.",
  },
  {
    label: "Activated",
    priority: "high",
    action: "Open Master Inbox, filter by the “Activated” label and check every interested prospect has a reply with two meeting slots and the booking link.",
  },
];
export type InboxLabelCount = { label: string; inbox: string; last7: number; last30: number; total: number };

const POSITIVE_SENTIMENTS = new Set(["positive", "interested", "meeting_request", "meeting_booked", "referral"]);

/** Reply rate is only ranked for campaigns with at least this many delivered. */
const RATE_MIN_DELIVERED = 1000;
const CAMPAIGN_ORDER = {
  delivered: sql.raw("x.delivered desc"),
  replies: sql.raw("x.replies desc, x.delivered desc"),
  positive: sql.raw("x.positive desc, x.replies desc"),
  rate: sql.raw(`(case when x.delivered >= ${RATE_MIN_DELIVERED} then x.replies::float / x.delivered else -1 end) desc, x.replies desc`),
} as const;

type Range = { from: string; to: string };
type Filters = { client?: string; platform?: string };

const day = (d: Date) => d.toISOString().slice(0, 10);

export function resolveRange(q: z.infer<typeof OutboundQuery>): Range {
  const today = new Date();
  if (q.range === "all") return { from: "1970-01-01", to: day(today) };
  if (q.range === "custom" && q.from && q.to) return q.from <= q.to ? { from: q.from, to: q.to } : { from: q.to, to: q.from };
  const days = q.range === "7d" ? 7 : q.range === "90d" ? 90 : 30;
  const from = new Date(today);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: day(from), to: day(today) };
}

/** WHERE fragments on outbound_campaigns `c` for the client/platform filters. */
function campaignFilter(f: Filters): SQL {
  const parts: SQL[] = [sql`true`];
  if (f.client === "unassigned") parts.push(sql`c.client_id is null`);
  else if (f.client) parts.push(sql`c.client_id = ${f.client}::uuid`);
  if (f.platform) parts.push(sql`c.platform = ${f.platform}`);
  return sql.join(parts, sql` and `);
}

const rows = async <T>(q: SQL) => ((await db.execute(q)).rows ?? []) as T[];

export type CampaignRow = {
  id: string;
  name: string;
  platform: string;
  status: string | null;
  client_id: string | null;
  client_name: string | null;
  delivered: number;
  replies: number;
  positive: number;
  open_actions: number;
};

export type ActionRow = {
  id: string;
  kind: "positive_reply_awaiting" | "duplicate_outreach" | "performance_decline" | "inbox_label";
  priority: "high" | "medium" | "low";
  status: "open" | "resolved" | "dismissed";
  client_id: string | null;
  client_name: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  prospect_email: string | null;
  prospect_name: string | null;
  source: string | null;
  issue: string;
  recommended_action: string;
  details: Record<string, unknown>;
  detected_at: Date;
  resolved_at: Date | null;
  resolved_by_name: string | null;
  investigation: { answer: string; model?: string | null; at: string; by?: string | null } | null;
};

export const outboundService = {
  // ── read: Outbound Overview ────────────────────────────────────────────────
  async overview(q: z.infer<typeof OutboundQuery>) {
    const range = resolveRange(q);
    const where = campaignFilter(q);
    // All time: a pulled campaign's lifetime totals (they already include its
    // daily changes); a pushed campaign's every day.
    const all = q.range === "all";
    // 7d / 30d / 90d: a pulled campaign's replies come from Meerkats' dated
    // reply log for that range (sending has no per-campaign dates).
    const win = q.range === "7d" || q.range === "30d" || q.range === "90d" ? q.range : null;
    const metric = (daily: string, total: string) =>
      all
        ? sql.raw(`case when t.campaign_id is not null then t.${total} else coalesce(sum(d.${daily}), 0) end`)
        : win && daily !== "delivered"
          ? sql.raw(`case when w.campaign_id is not null then w.${daily} else coalesce(sum(d.${daily}), 0) end`)
          : sql.raw(`coalesce(sum(d.${daily}), 0)`);
    const delivered = metric("delivered", "delivered");
    const replies = metric("replies", "replies");
    const positive = metric("positive_replies", "positive_replies");
    const [campaigns, [awaiting]] = await Promise.all([
      rows<CampaignRow>(sql`
        select * from (
        select c.id, c.name, c.platform, c.status, c.client_id, o.name as client_name,
          (${delivered})::int as delivered,
          (${replies})::int as replies,
          (${positive})::int as positive,
          (select count(*)::int from action_items a where a.campaign_id = c.id and a.status = 'open') as open_actions
        from outbound_campaigns c
        left join organizations o on o.id = c.client_id
        left join outbound_campaign_totals t on t.campaign_id = c.id
        left join outbound_campaign_windows w on w.campaign_id = c.id and w.window = ${win ?? "none"}
        left join outbound_campaign_daily d on d.campaign_id = c.id and d.day between ${range.from}::date and ${range.to}::date
        where ${where}
        group by c.id, o.name, t.campaign_id, t.delivered, t.replies, t.positive_replies, w.campaign_id, w.replies, w.positive_replies
        having (${delivered}) + (${replies}) > 0
          or exists (select 1 from action_items a where a.campaign_id = c.id and a.status = 'open')
        ) x
        order by ${CAMPAIGN_ORDER[q.sort ?? "delivered"]}, x.name
        limit 500`),
      rows<{ n: number }>(sql`
        select count(*)::int as n from action_items a
        join outbound_campaigns c on c.id = a.campaign_id
        where a.kind = 'positive_reply_awaiting' and a.status = 'open' and ${where}`),
    ]);
    const totals = campaigns.reduce(
      (t, c) => ({ delivered: t.delivered + c.delivered, replies: t.replies + c.replies, positive: t.positive + c.positive }),
      { delivered: 0, replies: 0, positive: 0 },
    );
    const [openActions] = await rows<{ n: number }>(sql`
      select count(*)::int as n from action_items a
      left join outbound_campaigns c on c.id = a.campaign_id
      where a.status = 'open' and ${where}`);
    // Sending by date for 7d/30d/90d: Instantly from Meerkats' range (account-wide,
    // so only without a client filter); EmailBison from the daily changes the
    // Meerkats pull records, which only exist since syncing started.
    let datedSent: {
      sent: number;
      instantly: number | null;
      emailbison: number | null;
      emailbisonSince: string | null;
      /** Reply rate inputs; Instantly only while EmailBison's history is shorter than the range. */
      rate: { replies: number; sent: number; instantlyOnly: boolean } | null;
    } | null = null;
    if (win && !q.client) {
      const wantInstantly = !q.platform || q.platform === "instantly";
      const wantEmailbison = !q.platform || q.platform === "emailbison";
      const [[pw], [eb], [first]] = await Promise.all([
        wantInstantly
          ? rows<{ sent: number }>(sql`select sent from outbound_platform_windows where platform = 'instantly' and "window" = ${win}`)
          : Promise.resolve([]),
        wantEmailbison
          ? rows<{ sent: number }>(sql`
              select coalesce(sum(d.sent), 0)::int as sent
              from outbound_campaign_daily d join outbound_campaigns c on c.id = d.campaign_id
              where c.platform = 'emailbison' and d.day between ${range.from}::date and ${range.to}::date`)
          : Promise.resolve([]),
        wantEmailbison
          ? rows<{ day: string | null }>(sql`select min(started_at)::date::text as day from meerkats_pull_runs where status = 'ok'`)
          : Promise.resolve([]),
      ]);
      const instantly = wantInstantly ? (pw?.sent ?? 0) : null;
      const emailbison = wantEmailbison ? (eb?.sent ?? 0) : null;
      if (instantly || emailbison || first?.day) {
        const emailbisonSince = wantEmailbison && first?.day && first.day > range.from ? first.day : null;
        const instantlyOnly = !!emailbisonSince && wantInstantly;
        const platforms = instantlyOnly ? ["instantly"] : [wantInstantly && "instantly", wantEmailbison && "emailbison"].filter(Boolean);
        datedSent = {
          sent: (instantly ?? 0) + (emailbison ?? 0),
          instantly,
          emailbison,
          // Only worth saying when tracking began inside the window.
          emailbisonSince,
          // EmailBison alone with partial history: no honest rate yet.
          rate: emailbisonSince && !wantInstantly ? null : {
            replies: campaigns.filter((c) => platforms.includes(c.platform)).reduce((a, c) => a + c.replies, 0),
            sent: instantlyOnly ? (instantly ?? 0) : (instantly ?? 0) + (emailbison ?? 0),
            instantlyOnly,
          },
        };
      }
    }
    return { range, totals: { ...totals, awaiting: awaiting?.n ?? 0 }, datedSent, campaigns, openActions: openActions?.n ?? 0 };
  },

  /** Open Action Centre items per kind (dashboard "Needs attention"). */
  async openActionsByKind() {
    const counts = await rows<{ kind: string; n: number }>(
      sql`select kind::text as kind, count(*)::int as n from action_items where status = 'open' group by kind`,
    );
    return Object.fromEntries(counts.map((c) => [c.kind, c.n])) as Partial<Record<string, number>>;
  },

  /** Filter options: clients that own campaigns, and platforms seen. */
  async filterOptions() {
    const [clients, platforms] = await Promise.all([
      rows<{ id: string; name: string }>(sql`
        select distinct o.id, o.name from organizations o join outbound_campaigns c on c.client_id = o.id order by o.name`),
      rows<{ platform: string }>(sql`select distinct platform from outbound_campaigns order by platform`),
    ]);
    return { clients, platforms: platforms.map((p) => p.platform) };
  },

  /** Assign (or clear) a campaign's client; open Action Centre items follow it. */
  async setCampaignClient(campaignId: string, clientId: string | null) {
    return db.transaction(async (tx) => {
      if (clientId) {
        const [org] = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, clientId));
        if (!org) throw AppError.notFound("organization");
      }
      const [c] = await tx
        .update(outboundCampaigns)
        .set({ clientId, updatedAt: new Date() })
        .where(eq(outboundCampaigns.id, campaignId))
        .returning();
      if (!c) throw AppError.notFound("campaign");
      await tx
        .update(actionItems)
        .set({ clientId })
        .where(and(eq(actionItems.campaignId, campaignId), eq(actionItems.status, "open")));
      return c;
    });
  },

  // ── read: Action Centre ────────────────────────────────────────────────────
  async listActions(q: z.infer<typeof ActionListQuery>) {
    const parts: SQL[] = [sql`a.status = ${q.status}`];
    if (q.kind) parts.push(sql`a.kind = ${q.kind}`);
    if (q.campaign) parts.push(sql`a.campaign_id = ${q.campaign}::uuid`);
    if (q.client === "unassigned") parts.push(sql`a.client_id is null`);
    else if (q.client) parts.push(sql`a.client_id = ${q.client}::uuid`);
    if (q.platform) parts.push(sql`a.source ilike ${"%" + q.platform + "%"}`);
    const where = sql.join(parts, sql` and `);
    const [items, counts] = await Promise.all([
      rows<ActionRow>(sql`
        ${ACTION_SELECT}
        where ${where}
        order by case a.priority when 'high' then 0 when 'medium' then 1 else 2 end, a.detected_at desc
        limit 300`),
      rows<{ kind: ActionRow["kind"]; n: number }>(sql`
        select a.kind, count(*)::int as n from action_items a where a.status = 'open' group by a.kind`),
    ]);
    return { items, counts: Object.fromEntries(counts.map((c) => [c.kind, c.n])) as Partial<Record<ActionRow["kind"], number>> };
  },

  async getAction(id: string) {
    const [item] = await rows<ActionRow>(sql`${ACTION_SELECT} where a.id = ${id}::uuid`);
    if (!item) throw AppError.notFound("action item");
    // Evidence for the investigation view, by kind.
    const evidence: Record<string, unknown> = {};
    if (item.kind === "performance_decline" && item.campaign_id) {
      evidence.daily = await rows<{ day: string; delivered: number; replies: number; positive_replies: number }>(sql`
        select to_char(day, 'YYYY-MM-DD') as day, delivered, replies, positive_replies from outbound_campaign_daily
        where campaign_id = ${item.campaign_id}::uuid and day > current_date - 28 order by day`);
    }
    if (item.kind === "positive_reply_awaiting" && item.prospect_email) {
      evidence.history = await rows<{ campaign: string; platform: string; received_at: Date; sentiment: string | null; snippet: string | null; responded_at: Date | null }>(sql`
        select c.name as campaign, c.platform, r.received_at, r.sentiment, r.snippet, r.responded_at
        from outbound_replies r join outbound_campaigns c on c.id = r.campaign_id
        where r.prospect_email = ${item.prospect_email} order by r.received_at desc limit 20`);
    }
    return { item, evidence };
  },

  async updateAction(principal: Principal, id: string, status: "open" | "resolved" | "dismissed") {
    const closing = status !== "open";
    const [a] = await db
      .update(actionItems)
      .set({ status, resolvedAt: closing ? new Date() : null, resolvedBy: closing ? actorId(principal) : null })
      .where(eq(actionItems.id, id))
      .returning();
    if (!a) throw AppError.notFound("action item");
    // A person handling a positive reply IS the response — record it so the
    // detector doesn't keep counting it as awaiting.
    if (status === "resolved" && a.replyId) {
      await db.update(outboundReplies).set({ respondedAt: new Date() }).where(and(eq(outboundReplies.id, a.replyId), sql`${outboundReplies.respondedAt} is null`));
    }
    return a;
  },

  /** AI Investigation: ask Meerkats (which holds the synced platform data) with the exception's context. */
  async investigate(principal: Principal, id: string, input: z.infer<typeof ActionInvestigate>) {
    const { item, evidence } = await this.getAction(id);
    const lines = [
      `You are helping an outbound lead-generation agency investigate an exception flagged by its Action Centre.`,
      `Issue type: ${item.kind.replaceAll("_", " ")} (priority ${item.priority}).`,
      `Client: ${item.client_name ?? "unassigned"}. Campaign: ${item.campaign_name ?? "—"}. Platform(s): ${item.source ?? "—"}.`,
      item.prospect_email ? `Prospect: ${item.prospect_name ?? ""} <${item.prospect_email}>.` : "",
      `What was detected: ${item.issue}.`,
      `Details: ${JSON.stringify(item.details).slice(0, 2000)}`,
      Object.keys(evidence).length ? `CRM evidence: ${JSON.stringify(evidence).slice(0, 3000)}` : "",
      `Using the synced ${item.source ?? "outreach"} data, explain the most likely cause, quantify it where the data allows, and give 3 concrete next steps for the account manager.`,
      input.question ? `The team member also asks: ${input.question}` : "",
    ].filter(Boolean);
    const res = (await otterChat.ask({ query: lines.join("\n"), model: input.model })) as { answer?: string; notes?: string; model?: string };
    const investigation = {
      answer: res.answer ?? res.notes ?? "No answer returned.",
      model: res.model ?? input.model ?? null,
      at: new Date().toISOString(),
      by: principal.kind === "user" ? principal.user.name : null,
    };
    await db.update(actionItems).set({ investigation }).where(eq(actionItems.id, id));
    return investigation;
  },

  // ── write: ingest from Meerkats flows ──────────────────────────────────────
  async pushCampaigns(input: z.infer<typeof OutboundCampaignsPush>) {
    const clientIds = await resolveClients(input.campaigns.map((c) => c.client));
    let days = 0;
    await db.transaction(async (tx) => {
      const saved = await tx
        .insert(outboundCampaigns)
        .values(
          input.campaigns.map((c, i) => ({
            platform: input.platform,
            externalId: c.externalId,
            name: c.name,
            status: c.status ?? null,
            clientId: clientIds[i],
          })),
        )
        .onConflictDoUpdate({
          target: [outboundCampaigns.platform, outboundCampaigns.externalId],
          set: {
            name: sql`excluded.name`,
            status: sql`coalesce(excluded.status, ${outboundCampaigns.status})`,
            // a manual assignment in the CRM always wins over the flow's hint
            clientId: sql`coalesce(${outboundCampaigns.clientId}, excluded.client_id)`,
            updatedAt: new Date(),
          },
        })
        .returning({ id: outboundCampaigns.id, externalId: outboundCampaigns.externalId });
      const idByExt = new Map(saved.map((s) => [s.externalId, s.id]));
      const daily = input.campaigns.flatMap((c) =>
        c.daily.map((d) => ({ campaignId: idByExt.get(c.externalId)!, day: d.day, sent: d.sent, delivered: d.delivered, replies: d.replies, positiveReplies: d.positiveReplies })),
      );
      for (let i = 0; i < daily.length; i += 500) {
        await tx
          .insert(outboundCampaignDaily)
          .values(daily.slice(i, i + 500))
          .onConflictDoUpdate({
            target: [outboundCampaignDaily.campaignId, outboundCampaignDaily.day],
            set: { sent: sql`excluded.sent`, delivered: sql`excluded.delivered`, replies: sql`excluded.replies`, positiveReplies: sql`excluded.positive_replies` },
          });
      }
      days = daily.length;
    });
    const detected = await this.detect();
    return { campaigns: input.campaigns.length, days, detected };
  },

  async pushReplies(input: z.infer<typeof OutboundRepliesPush>) {
    const campaignIds = await ensureCampaigns(input.platform, input.replies.map((r) => r.campaignExternalId));
    await db
      .insert(outboundReplies)
      .values(
        input.replies.map((r) => ({
          campaignId: campaignIds.get(r.campaignExternalId)!,
          externalId: r.externalId,
          prospectEmail: r.prospectEmail,
          prospectName: r.prospectName ?? null,
          prospectCompany: r.prospectCompany ?? null,
          receivedAt: r.receivedAt,
          sentiment: r.sentiment ?? null,
          isPositive: r.isPositive ?? POSITIVE_SENTIMENTS.has(r.sentiment ?? ""),
          snippet: r.snippet ?? null,
          respondedAt: r.respondedAt ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: [outboundReplies.campaignId, outboundReplies.externalId],
        set: {
          sentiment: sql`coalesce(excluded.sentiment, ${outboundReplies.sentiment})`,
          isPositive: sql`excluded.is_positive`,
          snippet: sql`coalesce(excluded.snippet, ${outboundReplies.snippet})`,
          respondedAt: sql`coalesce(${outboundReplies.respondedAt}, excluded.responded_at)`,
        },
      });
    const detected = await this.detect();
    return { replies: input.replies.length, detected };
  },

  async pushLeads(input: z.infer<typeof OutboundLeadsPush>) {
    const campaignIds = await ensureCampaigns(input.platform, input.leads.map((l) => l.campaignExternalId));
    await db
      .insert(outboundLeads)
      .values(
        input.leads.map((l) => ({
          campaignId: campaignIds.get(l.campaignExternalId)!,
          email: l.email,
          name: l.name ?? null,
          company: l.company ?? null,
          firstContactedAt: l.firstContactedAt ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: [outboundLeads.campaignId, outboundLeads.email],
        set: {
          name: sql`coalesce(excluded.name, ${outboundLeads.name})`,
          company: sql`coalesce(excluded.company, ${outboundLeads.company})`,
          firstContactedAt: sql`least(${outboundLeads.firstContactedAt}, excluded.first_contacted_at)`,
        },
      });
    const detected = await this.detect();
    return { leads: input.leads.length, detected };
  },

  /**
   * Action Centre items from Master Inbox label counts (Meerkats pull): one per
   * label and inbox with conversations labelled in the last 7 days, keyed by
   * ISO week. Open items from earlier weeks, or whose count fell to zero, are
   * auto-resolved. A person's resolve or dismiss holds for that week.
   */
  async syncInboxLabels(counts: InboxLabelCount[]) {
    const cfg = new Map(INBOX_LABELS.map((l) => [l.label.toLowerCase(), l]));
    const week = sql`to_char(current_date, 'IYYY-IW')`;
    const wanted = counts
      .filter((c) => c.last7 > 0 && cfg.has(c.label.toLowerCase()))
      .map((c) => ({ ...c, cfg: cfg.get(c.label.toLowerCase())!, slug: c.label.toLowerCase().replace(/[^a-z0-9]+/g, "-") }));
    return db.transaction(async (tx) => {
      const created: DetectedRow[] = [];
      for (const w of wanted) {
        const res = await tx.execute(sql`
          insert into action_items (kind, priority, dedupe_key, source, issue, recommended_action, details)
          values ('inbox_label', ${w.cfg.priority}::action_priority, 'inbox:' || ${w.slug} || ':' || ${w.inbox} || ':' || ${week},
            ${"masterinbox, " + w.inbox},
            ${`${w.last7} ${w.last7 === 1 ? "conversation" : "conversations"} labelled “${w.cfg.label}” in the last 7 days`},
            ${w.cfg.action},
            ${JSON.stringify({ label: w.cfg.label, inbox: w.inbox, last7: w.last7, last30: w.last30, total: w.total })}::jsonb)
          ${UPSERT_TAIL}`);
        created.push(...((res.rows ?? []) as DetectedRow[]).filter((r) => r.inserted));
      }
      const keep = wanted.map((w) => sql`${"inbox:" + w.slug + ":" + w.inbox + ":"} || ${week}`);
      const resolved = await tx.execute(sql`
        update action_items set status = 'resolved', resolved_at = now(), details = details || '{"autoResolved": true}'::jsonb
        where kind = 'inbox_label' and status = 'open'
          ${keep.length ? sql`and dedupe_key not in (${sql.join(keep, sql`, `)})` : sql``}`);
      for (const r of created) {
        await emitEvent(tx, "crm.action_item.created", {
          actionId: r.id,
          kind: r.kind,
          priority: r.priority,
          clientId: r.client_id,
          campaignId: r.campaign_id,
          prospectEmail: r.prospect_email,
          source: r.source,
          issue: r.issue,
          recommendedAction: r.recommended_action,
        });
      }
      return { open: wanted.length, created: created.length, autoResolved: (resolved as { rowCount?: number }).rowCount ?? 0 };
    });
  },

  // ── detection ──────────────────────────────────────────────────────────────
  /** Run every detector; emit crm.action_item.created for each NEW item. Returns counts of new items. */
  async detect() {
    return db.transaction(async (tx) => {
      const created: DetectedRow[] = [];
      for (const q of [detectAwaiting(), detectDuplicates(), detectDeclines()]) {
        const res = await tx.execute(q);
        created.push(...((res.rows ?? []) as DetectedRow[]).filter((r) => r.inserted));
      }
      // Auto-resolve exceptions whose condition has gone away.
      await tx.execute(sql`
        update action_items a set status = 'resolved', resolved_at = now(), details = a.details || '{"autoResolved": true}'::jsonb
        from outbound_replies r
        where a.reply_id = r.id and a.kind = 'positive_reply_awaiting' and a.status = 'open' and r.responded_at is not null`);
      await tx.execute(sql`
        update action_items a set status = 'resolved', resolved_at = now(), details = a.details || '{"autoResolved": true}'::jsonb
        where a.kind = 'duplicate_outreach' and a.status = 'open'
          and (select count(distinct l.campaign_id) from outbound_leads l where l.email = a.prospect_email) < 2`);
      for (const r of created) {
        await emitEvent(tx, "crm.action_item.created", {
          actionId: r.id,
          kind: r.kind,
          priority: r.priority,
          clientId: r.client_id,
          campaignId: r.campaign_id,
          prospectEmail: r.prospect_email,
          source: r.source,
          issue: r.issue,
          recommendedAction: r.recommended_action,
        });
      }
      const by = (k: string) => created.filter((c) => c.kind === k).length;
      return { positiveRepliesAwaiting: by("positive_reply_awaiting"), duplicateOutreach: by("duplicate_outreach"), performanceDecline: by("performance_decline") };
    });
  },
};

type DetectedRow = {
  id: string;
  kind: ActionRow["kind"];
  priority: ActionRow["priority"];
  client_id: string | null;
  campaign_id: string | null;
  prospect_email: string | null;
  source: string | null;
  issue: string;
  recommended_action: string;
  inserted: boolean;
};

const ACTION_SELECT = sql`
  select a.id, a.kind, a.priority, a.status, a.client_id, o.name as client_name, a.campaign_id, c.name as campaign_name,
    a.prospect_email, a.prospect_name, a.source, a.issue, a.recommended_action, a.details, a.detected_at,
    a.resolved_at, u.name as resolved_by_name, a.investigation
  from action_items a
  left join organizations o on o.id = a.client_id
  left join outbound_campaigns c on c.id = a.campaign_id
  left join users u on u.id = a.resolved_by`;

const UPSERT_TAIL = sql`
  on conflict (dedupe_key) do update set details = excluded.details, issue = excluded.issue, priority = excluded.priority
    where action_items.status = 'open'
  returning id, kind, priority, client_id, campaign_id, prospect_email, source, issue, recommended_action, (xmax = 0) as inserted`;

function detectAwaiting(): SQL {
  return sql`
    insert into action_items (kind, priority, dedupe_key, client_id, campaign_id, reply_id, prospect_email, prospect_name, source, issue, recommended_action, details)
    select 'positive_reply_awaiting', 'high', 'reply:' || r.id, c.client_id, c.id, r.id, r.prospect_email, r.prospect_name, c.platform,
      'Positive reply from ' || coalesce(nullif(r.prospect_name, ''), r.prospect_email) || coalesce(' (' || nullif(r.prospect_company, '') || ')', '') || ' has no response yet',
      'Respond today: thank them, propose two meeting slots and include the booking link. Then mark the lead as handled on the platform.',
      jsonb_build_object('receivedAt', r.received_at, 'sentiment', r.sentiment, 'snippet', r.snippet, 'company', r.prospect_company)
    from outbound_replies r join outbound_campaigns c on c.id = r.campaign_id
    where r.is_positive and r.responded_at is null and r.received_at > now() - make_interval(days => ${AWAITING_LOOKBACK_DAYS})
    ${UPSERT_TAIL}`;
}

function detectDuplicates(): SQL {
  return sql`
    with touches as (
      select l.email, l.name, l.first_contacted_at, c.id as campaign_id, c.name as campaign, c.platform, c.client_id, o.name as client
      from outbound_leads l
      join outbound_campaigns c on c.id = l.campaign_id
      left join organizations o on o.id = c.client_id
      where coalesce(l.first_contacted_at, now()) > now() - make_interval(days => ${DUPLICATE_WINDOW_DAYS})
    ), dup as (
      select email, max(name) as name,
        count(distinct campaign_id)::int as n,
        count(distinct client_id)::int as nclients,
        count(distinct platform)::int as nplatforms,
        string_agg(distinct platform, ', ') as platforms,
        (array_agg(client_id order by first_contacted_at nulls last))[1] as client_id,
        (array_agg(campaign_id order by first_contacted_at desc nulls first))[1] as latest_campaign_id,
        jsonb_agg(jsonb_build_object('campaignId', campaign_id, 'campaign', campaign, 'platform', platform, 'clientId', client_id, 'client', client, 'firstContactedAt', first_contacted_at)
          order by first_contacted_at nulls last) as campaigns
      from touches group by email having count(distinct campaign_id) > 1
      limit 500
    )
    insert into action_items (kind, priority, dedupe_key, client_id, campaign_id, prospect_email, prospect_name, source, issue, recommended_action, details)
    select 'duplicate_outreach', 'medium', 'dup:' || email, client_id, latest_campaign_id, email, name, platforms,
      email || ' is being contacted by ' || n || ' campaigns'
        || case when nplatforms > 1 then ' across ' || nplatforms || ' platforms' else '' end
        || case when nclients > 1 then ' for ' || nclients || ' different clients' else '' end,
      'Keep the prospect in the earliest campaign and remove or pause them in the others, so they don''t receive overlapping sequences.',
      jsonb_build_object('campaigns', campaigns, 'campaignCount', n, 'clientCount', nclients)
    from dup
    ${UPSERT_TAIL}`;
}

function detectDeclines(): SQL {
  return sql`
    with w as (
      select c.id, c.name, c.platform, c.client_id,
        coalesce(sum(d.delivered) filter (where d.day > current_date - 7), 0) as cur_del,
        coalesce(sum(d.replies) filter (where d.day > current_date - 7), 0) as cur_rep,
        coalesce(sum(d.delivered) filter (where d.day <= current_date - 7), 0) as prev_del,
        coalesce(sum(d.replies) filter (where d.day <= current_date - 7), 0) as prev_rep
      from outbound_campaigns c
      join outbound_campaign_daily d on d.campaign_id = c.id and d.day > current_date - 14
      group by c.id
    ), f as (
      select *, cur_rep::numeric / cur_del as cur_rate, prev_rep::numeric / prev_del as prev_rate
      from w where cur_del >= ${DECLINE_MIN_DELIVERED} and prev_del >= ${DECLINE_MIN_DELIVERED} and prev_rep > 0
    )
    insert into action_items (kind, priority, dedupe_key, client_id, campaign_id, source, issue, recommended_action, details)
    select 'performance_decline',
      case when cur_rate <= prev_rate * 0.4 then 'medium'::action_priority else 'low'::action_priority end,
      'decline:' || id || ':' || to_char(current_date, 'IYYY-IW'), client_id, id, platform,
      'Reply rate fell from ' || round(prev_rate * 100, 1) || '% to ' || round(cur_rate * 100, 1) || '% week over week ('
        || round((cur_rate / prev_rate - 1) * 100) || '%)',
      'Check deliverability first (bounces, mailbox health, spam placement), then test a new subject line or opener before sending more volume.',
      jsonb_build_object('currentDelivered', cur_del, 'currentReplies', cur_rep, 'previousDelivered', prev_del, 'previousReplies', prev_rep,
        'currentRate', round(cur_rate, 4), 'previousRate', round(prev_rate, 4))
    from f where cur_rate <= prev_rate * ${DECLINE_RATIO}
    ${UPSERT_TAIL}`;
}

/** Match each client hint to an organization: domain first, then exact name. Never creates one. */
async function resolveClients(hints: Array<{ domain?: string; name?: string } | undefined>): Promise<(string | null)[]> {
  const norm = (d?: string) => d?.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] || undefined;
  const domains = [...new Set(hints.map((h) => norm(h?.domain)).filter(Boolean))] as string[];
  const names = [...new Set(hints.map((h) => h?.name?.toLowerCase()).filter(Boolean))] as string[];
  if (!domains.length && !names.length) return hints.map(() => null);
  const orgs = await db
    .select({ id: organizations.id, domain: organizations.domain, name: organizations.name })
    .from(organizations)
    .where(
      sql`${domains.length ? inArray(organizations.domain, domains) : sql`false`} or ${names.length ? sql`lower(${organizations.name}) in ${names}` : sql`false`}`,
    );
  return hints.map((h) => {
    const d = norm(h?.domain);
    const n = h?.name?.toLowerCase();
    return orgs.find((o) => d && o.domain === d)?.id ?? orgs.find((o) => n && o.name.toLowerCase() === n)?.id ?? null;
  });
}

/** Campaign ids by external id; replies/leads can arrive before their campaign, so stubs are created. */
async function ensureCampaigns(platform: string, externalIds: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(externalIds)];
  await db
    .insert(outboundCampaigns)
    .values(unique.map((externalId) => ({ platform, externalId, name: externalId })))
    .onConflictDoNothing({ target: [outboundCampaigns.platform, outboundCampaigns.externalId] });
  const found = await db
    .select({ id: outboundCampaigns.id, externalId: outboundCampaigns.externalId })
    .from(outboundCampaigns)
    .where(and(eq(outboundCampaigns.platform, platform), inArray(outboundCampaigns.externalId, unique)));
  return new Map(found.map((f) => [f.externalId, f.id]));
}
