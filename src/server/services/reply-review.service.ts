import Anthropic from "@anthropic-ai/sdk";
import { sicIndustry } from "./sic";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@/server/api/errors";
import { db } from "@/server/db/client";
import {
  ICP_FITS,
  LIKELY_CAUSES,
  NEGATIVE_CATEGORIES,
  RECOMMENDATION_AREAS,
  REPLY_CATEGORIES,
  replyReviews,
  type CopyPart,
  type RcaReview,
  type RecommendationArea,
  type ReplyCategory,
} from "@/server/db/schema";
import { anthropicApiKey } from "./event-definitions.service";
import { COPY_RULES, ICP_CANVAS } from "./reply-rca-rules";

/**
 * Negative replies and their root cause.
 *
 * Rows arrive from Meerkats (fct_reply_sent_copy: the Master Inbox reply, who
 * sent it, and the Instantly / EmailBison email it answered) through
 * POST /api/v1/external/reply-reviews. Each reply is categorised by GrowLexi's
 * own scheme (not Master Inbox labels). Each negative reply then gets one RCA
 * record, in this order:
 *   1. ICP fit against the Capturely ICP canvas. Poor fit = a targeting issue:
 *      no copy analysis, the recommendation is about the list.
 *   2. Only if the fit is good or uncertain: hook, body and CTA scored against
 *      the 2026 cold email rules.
 *   3. The reason the prospect stated, kept apart from the cause the AI infers.
 *   4. One recommendation area, from the scenario table (targeting, hook, body,
 *      CTA, sequence, or none when there is no obvious copy issue).
 * A person can override the category; the AI never overwrites that.
 */

const MODEL = "claude-opus-5-5";
const PAGE_SIZE = 50;
const CONCURRENCY = 4;

const Part = z.object({
  score: z.number().int().min(1).max(3),
  finding: z.string(),
  suggestion: z.string().nullable(),
});

const ReviewOutput = z.object({
  category: z.enum(REPLY_CATEGORIES),
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  rca: z
    .object({
      stated_reason: z.string().nullable(),
      stated_quote: z.string().nullable(),
      icp_fit: z.enum(ICP_FITS),
      icp_rule: z.string().nullable(),
      icp_evidence: z.string(),
      copy: z.object({ hook: Part, body: Part, cta: Part }).nullable(),
      inferred_cause: z.enum(LIKELY_CAUSES),
      inferred_why: z.string(),
      evidence: z.array(z.string()),
      recommendation_area: z.enum(RECOMMENDATION_AREAS),
      recommendation: z.string(),
    })
    .nullable(),
});
type Output = z.infer<typeof ReviewOutput>;

const SYSTEM = `You do root-cause analysis on replies to GrowLexi's cold emails. GrowLexi is a lead-generation agency running cold email for its client Capturely; the repliers are Capturely's prospects. The goal is to help GrowLexi improve targeting and copy, without blaming the copy for everything.

Core principle: first establish whether the right person was contacted, then whether the right message was sent. Keep what the prospect said separate from what you infer.

STEP 0. Pick ONE category for the prospect's reply (ignore quoted earlier emails and signatures):
- remove_me: asks to stop, unsubscribe, be removed, or not be contacted again.
- hostile: angry or rude, calls it spam, threatens to report.
- not_interested: says no, without asking to be removed.
- wrong_person: not the right contact, left the company, forwards elsewhere.
- not_now: timing objection, maybe later.
- positive: interested, asks a question or for details, agrees to talk.
- auto_reply: out of office or any automated response.
- other: anything else.
summary: one sentence a manager can scan.
If the category is NOT remove_me, hostile, not_interested or wrong_person, set rca to null and stop.

For those four negative categories, fill rca:

STEP 1. Stated reason (confirmed). stated_reason = the reason the prospect gave, in a few plain words (e.g. "already has a photographer", "not my area", "too small", "bad timing", "asked to be removed, no reason"). stated_quote = their exact words for it, or null. If they gave no reason, stated_reason = null. Never put your own inference here.

STEP 2. ICP fit, using ONLY the ICP canvas below. Apply its rules in order: hard no-fit rules first (any one = poor), then good fit, else uncertain. Use the prospect's title, company, location, industry and headcount when given; the campaign name encodes the targeted size band, region and function (e.g. "50-200 - UK - HR - Director+") and counts as the size source when the prospect's own data is missing. icp_rule = the rule that decided it (e.g. "Hard no-fit 1: wrong function") or null. icp_evidence = the exact field values or reply words you relied on, saying "inferred" for anything you guessed (such as industry from a company name).

STEP 3. Copy analysis, ONLY if icp_fit is good or uncertain AND an email we sent is given. Otherwise copy = null. Score hook (subject + first line), body and CTA 1-3 with the rubric in the copy rules below. finding = one sentence quoting the words you mean. suggestion = a better version ONLY when the score is 1, else null. Instantly copy is a template with spintax like {{RANDOM|a|b}} and {{variables}}: judge the options as a set. Use the step number: a "stop emailing me" at step 3+ usually means too many follow-ups, not weak copy.

STEP 4. inferred_cause = your single best hypothesis:
- targeting (use when icp_fit is poor): wrong_title, wrong_company (size, industry or competitor), wrong_market (country), bad_data (left the company, role inbox, wrong person in the data).
- copy (only when icp_fit is good or uncertain and that part scored 1): weak_hook, weak_body, weak_cta, too_many_followups.
- prospect-side, not fixable by copy: timing, has_solution.
- no_copy_issue: right person, copy scores 2-3, and a no is simply a no.
- unclear: not enough to say.
inferred_why = one sentence, written as a hypothesis ("Likely...", "Probably..."). evidence = 1-4 short bullets of facts you used (field values, reply words, copy words), each marked "stated", "data" or "inferred".

STEP 5. Recommendation, following this table exactly:
- icp_fit poor -> area "targeting": a concrete list or segment change (which titles, sizes or markets to exclude or add). No copy suggestions.
- fit good/uncertain and a copy part scored 1 -> area "hook", "body" or "cta" for the weakest part, with the rewrite.
- too many follow-ups -> area "sequence".
- fit good/uncertain, no part scored 1 -> area "none": report the finding plainly; do not force a recommendation.

Do not assume every negative reply means poor copy. Uncertain fit means say what data is missing.

<icp_canvas>
${ICP_CANVAS}
</icp_canvas>

<cold_email_rules>
${COPY_RULES}
</cold_email_rules>`;

type ListQuery = {
  view: "negative" | "all" | "unreviewed";
  category?: ReplyCategory;
  cause?: string;
  icp?: string;
  area?: string;
  campaign?: string;
  channel?: string;
  days: number;
  q?: string;
  page: number;
};

type PushRow = {
  messageId: string;
  receivedAt: Date;
  contactEmail: string;
  contactName?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  location?: string | null;
  companyIndustry?: string | null;
  sicCode?: string | null;
  companyEmployees?: number | null;
  country?: string | null;
  channel?: string | null;
  campaignName?: string | null;
  sentStep?: number | null;
  sentVariant?: string | null;
  sentSubject?: string | null;
  sentBody?: string | null;
  replySubject?: string | null;
  replyBody: string;
};

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

function filters(q: Omit<ListQuery, "page" | "view"> & { view?: ListQuery["view"] }): SQL | undefined {
  const since = new Date(Date.now() - q.days * 86_400_000);
  const parts: (SQL | undefined)[] = [gte(replyReviews.receivedAt, since)];
  if (q.view === "negative") parts.push(eq(replyReviews.isNegative, true));
  if (q.view === "unreviewed") parts.push(isNull(replyReviews.reviewedAt));
  if (q.category) parts.push(eq(replyReviews.category, q.category));
  if (q.cause) parts.push(eq(replyReviews.likelyCause, q.cause));
  if (q.icp) parts.push(eq(replyReviews.icpFit, q.icp));
  if (q.area) parts.push(eq(replyReviews.recommendationArea, q.area));
  if (q.campaign) parts.push(eq(replyReviews.campaignName, q.campaign));
  if (q.channel) parts.push(eq(replyReviews.channel, q.channel));
  if (q.q) {
    const like = `%${q.q}%`;
    parts.push(
      or(
        ilike(replyReviews.replyBody, like),
        ilike(replyReviews.contactEmail, like),
        ilike(replyReviews.companyName, like),
        ilike(replyReviews.contactName, like),
      ),
    );
  }
  return and(...parts);
}

async function client() {
  const { key } = await anthropicApiKey();
  if (!key) throw new AppError("internal", "Anthropic API key is not set (Admin → Meerkats.ai integration)");
  return new Anthropic({ apiKey: key });
}

/** One Claude call: category, then (for negatives) the RCA record. */
async function reviewOne(anthropic: Anthropic, row: typeof replyReviews.$inferSelect) {
  const sent = row.sentSubject || row.sentBody
    ? `Subject: ${row.sentSubject || "(thread follow-up, no new subject)"}\n${row.sentBody ?? ""}`
    : "(no sent email available)";
  const known = (v: string | number | null | undefined) => (v == null || v === "" ? "unknown" : String(v));
  const prompt = `Prospect
- Name: ${known(row.contactName)}
- Email domain: ${row.contactEmail.split("@")[1] ?? "unknown"}
- Job title: ${known(row.jobTitle)}
- Company: ${known(row.companyName)}
- Location: ${known(row.location)}
- Country: ${known(row.country)}
- Industry: ${known(row.companyIndustry)}${row.sicCode ? ` (from Apollo SIC ${row.sicCode})` : ""}
- Employees: ${known(row.companyEmployees)}

Outreach
- Channel: ${known(row.channel)}
- Campaign: ${known(row.campaignName)}
- Sequence step: ${known(row.sentStep)} · Variant: ${known(row.sentVariant)}

<their_reply>
${row.replyBody}
</their_reply>

<email_we_sent>
${sent}
</email_we_sent>`;

  const res = await anthropic.beta.messages.parse({
    model: MODEL,
    max_tokens: 8000,
    output_config: { effort: "medium", format: betaZodOutputFormat(ReviewOutput) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: prompt }],
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined to review this reply");
  const out = res.parsed_output;
  if (!out) throw new Error(`No review returned (stop: ${res.stop_reason})`);
  return { out, model: res.model };
}

const COPY_AREAS = ["hook", "body", "cta"] as const;

/**
 * Turn the model's answer into the stored RCA record, enforcing the rules the prompt states:
 * poor fit never carries copy analysis and always recommends targeting; a copy recommendation
 * must point at a part that scored 1; no weak part means no forced recommendation.
 */
function toRca(out: Output, model: string, hasSentCopy: boolean): RcaReview {
  const r = out.rca;
  if (!r) {
    // a person marked it negative but the model saw no negative reply: record what we know
    return {
      summary: out.summary,
      statedReason: null,
      statedQuote: null,
      icp: { fit: "uncertain", rule: null, evidence: "Not analysed: the AI did not read this reply as negative." },
      copy: null,
      inferredCause: "unclear",
      inferredWhy: "Review again to analyse it as a negative reply.",
      evidence: [],
      recommendation: { area: "none", text: "No recommendation." },
      confidence: out.confidence,
      model,
    };
  }
  const part = (p: { score: number; finding: string; suggestion: string | null }): CopyPart => {
    const score = Math.min(3, Math.max(1, Math.round(p.score))) as 1 | 2 | 3;
    return { score, finding: p.finding, suggestion: score === 1 ? p.suggestion : null };
  };
  const fit = r.icp_fit;
  const copy = fit !== "poor" && hasSentCopy && r.copy ? { hook: part(r.copy.hook), body: part(r.copy.body), cta: part(r.copy.cta) } : null;

  let area: RecommendationArea = r.recommendation_area;
  if (fit === "poor") area = "targeting";
  else if (area === "targeting") area = "none";
  if (COPY_AREAS.includes(area as (typeof COPY_AREAS)[number])) {
    const weak = copy ? COPY_AREAS.filter((k) => copy[k].score === 1) : [];
    if (!weak.includes(area as (typeof COPY_AREAS)[number])) area = weak[0] ?? "none";
  }

  return {
    summary: out.summary,
    statedReason: r.stated_reason,
    statedQuote: r.stated_quote,
    icp: { fit, rule: r.icp_rule, evidence: r.icp_evidence },
    copy,
    inferredCause: r.inferred_cause,
    inferredWhy: r.inferred_why,
    evidence: r.evidence.slice(0, 6),
    recommendation: { area, text: r.recommendation },
    confidence: out.confidence,
    model,
  };
}

/** Non-negative replies keep only the one-line summary. */
function emptyReview(out: Output, model: string): RcaReview {
  return {
    summary: out.summary,
    statedReason: null,
    statedQuote: null,
    icp: { fit: "uncertain", rule: null, evidence: "" },
    copy: null,
    inferredCause: "unclear",
    inferredWhy: "",
    evidence: [],
    recommendation: { area: "none", text: "" },
    confidence: out.confidence,
    model,
  };
}

async function runPool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

export const replyReviewService = {
  /** Upsert pushed replies by message id. Keeps the category and review already made. */
  async push(rows: PushRow[]) {
    const values = rows.map((r) => ({
      messageId: r.messageId,
      receivedAt: r.receivedAt,
      contactEmail: r.contactEmail.toLowerCase(),
      contactName: blank(r.contactName),
      jobTitle: blank(r.jobTitle),
      companyName: blank(r.companyName),
      location: blank(r.location),
      companyIndustry: blank(r.companyIndustry) ?? sicIndustry(r.sicCode),
      sicCode: r.sicCode ?? null,
      companyEmployees: r.companyEmployees ?? null,
      country: blank(r.country),
      channel: blank(r.channel),
      campaignName: blank(r.campaignName),
      sentStep: r.sentStep ?? null,
      sentVariant: blank(r.sentVariant),
      sentSubject: blank(r.sentSubject),
      sentBody: blank(r.sentBody),
      replySubject: blank(r.replySubject),
      replyBody: r.replyBody,
    }));
    const saved = await db
      .insert(replyReviews)
      .values(values)
      .onConflictDoUpdate({
        target: replyReviews.messageId,
        set: {
          // later pushes may carry copy that wasn't matched yet; never blank out what we have
          sentSubject: sql`coalesce(excluded.sent_subject, ${replyReviews.sentSubject})`,
          sentBody: sql`coalesce(excluded.sent_body, ${replyReviews.sentBody})`,
          sentStep: sql`coalesce(excluded.sent_step, ${replyReviews.sentStep})`,
          sentVariant: sql`coalesce(excluded.sent_variant, ${replyReviews.sentVariant})`,
          campaignName: sql`coalesce(excluded.campaign_name, ${replyReviews.campaignName})`,
          jobTitle: sql`coalesce(excluded.job_title, ${replyReviews.jobTitle})`,
          companyName: sql`coalesce(excluded.company_name, ${replyReviews.companyName})`,
          location: sql`coalesce(excluded.location, ${replyReviews.location})`,
          companyIndustry: sql`coalesce(excluded.company_industry, ${replyReviews.companyIndustry})`,
          sicCode: sql`coalesce(excluded.sic_code, ${replyReviews.sicCode})`,
          companyEmployees: sql`coalesce(excluded.company_employees, ${replyReviews.companyEmployees})`,
          country: sql`coalesce(excluded.country, ${replyReviews.country})`,
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: replyReviews.id, created: sql<boolean>`(xmax = 0)` });
    return { received: rows.length, created: saved.filter((s) => s.created).length, updated: saved.filter((s) => !s.created).length };
  },

  /** Review the given replies, or the next batch nobody has reviewed. A person's category is kept. */
  async review(input: { ids?: string[]; limit: number }) {
    const rows = input.ids?.length
      ? await db.select().from(replyReviews).where(inArray(replyReviews.id, input.ids))
      : await db.select().from(replyReviews).where(isNull(replyReviews.reviewedAt)).orderBy(desc(replyReviews.receivedAt)).limit(input.limit);
    if (!rows.length) return { reviewed: 0, failed: 0, remaining: await this.unreviewedCount() };
    const anthropic = await client();
    let reviewed = 0;
    let failed = 0;
    await runPool(rows, CONCURRENCY, async (row) => {
      try {
        const { out, model } = await reviewOne(anthropic, row);
        const keepHuman = row.categorySource === "human" && row.category;
        const category = (keepHuman ? row.category : out.category) as ReplyCategory;
        const isNegative = NEGATIVE_CATEGORIES.includes(category);
        const review = isNegative ? toRca(out, model, Boolean(row.sentBody || row.sentSubject)) : null;
        await db
          .update(replyReviews)
          .set({
            category,
            categorySource: keepHuman ? "human" : "ai",
            isNegative,
            likelyCause: review?.inferredCause ?? null,
            icpFit: review?.icp.fit ?? null,
            statedReason: review?.statedReason ?? null,
            recommendationArea: review?.recommendation.area ?? null,
            review: review ?? (out.summary ? emptyReview(out, model) : null),
            reviewedAt: new Date(),
            reviewError: null,
            updatedAt: new Date(),
          })
          .where(eq(replyReviews.id, row.id));
        reviewed++;
      } catch (err) {
        failed++;
        if (err instanceof Anthropic.AuthenticationError) throw new AppError("internal", "Anthropic rejected the API key");
        const msg = err instanceof Anthropic.RateLimitError ? "Claude is rate limited, try again shortly" : err instanceof Error ? err.message : String(err);
        await db.update(replyReviews).set({ reviewError: msg.slice(0, 500), updatedAt: new Date() }).where(eq(replyReviews.id, row.id));
      }
    });
    return { reviewed, failed, remaining: await this.unreviewedCount() };
  },

  async unreviewedCount() {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(replyReviews).where(isNull(replyReviews.reviewedAt));
    return r?.n ?? 0;
  },

  /** A person sets the category; the AI won't change it on a re-review. */
  async setCategory(id: string, category: ReplyCategory) {
    const [row] = await db
      .update(replyReviews)
      .set({ category, categorySource: "human", isNegative: NEGATIVE_CATEGORIES.includes(category), updatedAt: new Date() })
      .where(eq(replyReviews.id, id))
      .returning();
    if (!row) throw new AppError("not_found", "Reply not found");
    return row;
  },

  async get(id: string) {
    const [row] = await db.select().from(replyReviews).where(eq(replyReviews.id, id));
    if (!row) throw new AppError("not_found", "Reply not found");
    return row;
  },

  async list(q: ListQuery) {
    const where = filters(q);
    const [items, [{ n }]] = await Promise.all([
      db
        .select()
        .from(replyReviews)
        .where(where)
        .orderBy(desc(replyReviews.receivedAt))
        .limit(PAGE_SIZE)
        .offset((q.page - 1) * PAGE_SIZE),
      db.select({ n: sql<number>`count(*)::int` }).from(replyReviews).where(where),
    ]);
    return { items, total: n, page: q.page, pageSize: PAGE_SIZE };
  },

  /** Headline numbers for the window: replies, how many are negative, and the split by category and cause. */
  async summary(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const inWindow = gte(replyReviews.receivedAt, since);
    const [totals] = await db
      .select({
        replies: sql<number>`count(*)::int`,
        reviewed: sql<number>`count(${replyReviews.reviewedAt})::int`,
        negative: sql<number>`count(*) filter (where ${replyReviews.isNegative})::int`,
        negativeWithCopy: sql<number>`count(*) filter (where ${replyReviews.isNegative} and ${replyReviews.sentBody} is not null)::int`,
      })
      .from(replyReviews)
      .where(inWindow);
    const byCategory = await db
      .select({ key: replyReviews.category, n: sql<number>`count(*)::int` })
      .from(replyReviews)
      .where(and(inWindow, sql`${replyReviews.category} is not null`))
      .groupBy(replyReviews.category);
    const byCause = await db
      .select({ key: replyReviews.likelyCause, n: sql<number>`count(*)::int` })
      .from(replyReviews)
      .where(and(inWindow, eq(replyReviews.isNegative, true), sql`${replyReviews.likelyCause} is not null`))
      .groupBy(replyReviews.likelyCause)
      .orderBy(desc(sql`count(*)`));
    const byIcp = await db
      .select({ key: replyReviews.icpFit, n: sql<number>`count(*)::int` })
      .from(replyReviews)
      .where(and(inWindow, eq(replyReviews.isNegative, true), sql`${replyReviews.icpFit} is not null`))
      .groupBy(replyReviews.icpFit);
    const byArea = await db
      .select({ key: replyReviews.recommendationArea, n: sql<number>`count(*)::int` })
      .from(replyReviews)
      .where(and(inWindow, eq(replyReviews.isNegative, true), sql`${replyReviews.recommendationArea} is not null`))
      .groupBy(replyReviews.recommendationArea)
      .orderBy(desc(sql`count(*)`));
    return { days, ...totals, byCategory, byCause, byIcp, byArea };
  },

  /**
   * Copy patterns: per campaign · step · variant, how many replies came back, how many were
   * negative, the most common cause, and one example subject. Sorted by negative replies.
   */
  async patterns(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await db.execute<{
      campaign_name: string | null;
      channel: string | null;
      sent_step: number | null;
      sent_variant: string | null;
      replies: number;
      negative: number;
      remove_me: number;
      poor_fit: number;
      top_cause: string | null;
      sample_subject: string | null;
    }>(sql`
      with base as (
        select campaign_name, channel, sent_step, sent_variant, is_negative, category, likely_cause, icp_fit, sent_subject
        from reply_reviews
        where received_at >= ${since} and sent_body is not null
      )
      select campaign_name, max(channel) as channel, sent_step, sent_variant,
             count(*)::int as replies,
             count(*) filter (where is_negative)::int as negative,
             count(*) filter (where category = 'remove_me')::int as remove_me,
             count(*) filter (where is_negative and icp_fit = 'poor')::int as poor_fit,
             mode() within group (order by likely_cause) filter (where is_negative and likely_cause is not null) as top_cause,
             max(nullif(sent_subject, '')) as sample_subject
      from base
      group by campaign_name, sent_step, sent_variant
      having count(*) filter (where is_negative) > 0
      order by negative desc, replies desc
      limit 100
    `);
    return rows.rows;
  },

  async filterOptions() {
    const [campaigns, channels] = await Promise.all([
      db
        .selectDistinct({ v: replyReviews.campaignName })
        .from(replyReviews)
        .where(sql`${replyReviews.campaignName} is not null`)
        .orderBy(replyReviews.campaignName),
      db.selectDistinct({ v: replyReviews.channel }).from(replyReviews).where(sql`${replyReviews.channel} is not null`),
    ]);
    return { campaigns: campaigns.map((c) => c.v!), channels: channels.map((c) => c.v!) };
  },
};
