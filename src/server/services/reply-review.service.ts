import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@/server/api/errors";
import { db } from "@/server/db/client";
import {
  LIKELY_CAUSES,
  NEGATIVE_CATEGORIES,
  REPLY_CATEGORIES,
  replyReviews,
  type CopyReview,
  type ReplyCategory,
} from "@/server/db/schema";
import { anthropicApiKey } from "./event-definitions.service";

/**
 * Negative replies and the copy that caused them.
 *
 * Rows arrive from Meerkats (fct_reply_sent_copy: the Master Inbox reply, who
 * sent it, and the Instantly / EmailBison email it answered) through
 * POST /api/v1/external/reply-reviews. Each reply is then categorised by
 * GrowLexi's own scheme (not Master Inbox labels) and, when negative, the
 * sent copy is reviewed: hook, body, CTA, ICP fit and the likely cause.
 * A person can override the category; the AI never overwrites that.
 */

const MODEL = "claude-opus-5-5";
const PAGE_SIZE = 50;
const CONCURRENCY = 4;

const ReviewOutput = z.object({
  category: z.enum(REPLY_CATEGORIES),
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  hook: z.string().nullable(),
  body: z.string().nullable(),
  cta: z.string().nullable(),
  icp_fit: z.string().nullable(),
  likely_cause: z.enum(LIKELY_CAUSES).nullable(),
});

const SYSTEM = `You review replies to GrowLexi's cold outbound emails, for an agency that wants to learn why prospects push back.

First pick ONE category for the prospect's reply (ignore quoted earlier emails and signatures):
- remove_me: asks to stop, unsubscribe, be removed, or not be contacted again.
- hostile: angry or rude, calls it spam, threatens to report.
- not_interested: says no, without asking to be removed.
- wrong_person: not the right contact, left the company, forwards elsewhere.
- not_now: timing objection, maybe later.
- positive: interested, asks a question or for details, agrees to talk.
- auto_reply: out of office or any automated response.
- other: anything else.

If the category is remove_me, hostile, not_interested or wrong_person, review the email we sent, judging it against this person's title and company. One short, specific sentence each, quoting the words you mean:
- hook: did the subject and first line earn attention from this person, or misfire?
- body: relevance, length, tone, clarity.
- cta: clear and easy, or pushy / vague?
- icp_fit: was this title and company a sensible target for the offer?
- likely_cause: the single most likely reason for the negative reply: wrong_hook, poor_icp_fit, weak_body, pushy_cta, too_many_followups (a late step in the sequence), list_quality (bad data, role mailbox, wrong person), or unclear.
Instantly copy can contain spintax like {{RANDOM|a|b}} and unrendered {{variables}}; judge the options as a set. If no sent email is given, set hook, body and cta to null and judge only icp_fit.

For any other category, set hook, body, cta, icp_fit and likely_cause to null.

summary: one sentence a manager can scan, e.g. "Asked to be removed; generic headshot hook to a VP of Operations at a 30-person brewery."`;

type ListQuery = {
  view: "negative" | "all" | "unreviewed";
  category?: ReplyCategory;
  cause?: string;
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

/** One Claude call: category + (for negatives) the copy review. */
async function reviewOne(anthropic: Anthropic, row: typeof replyReviews.$inferSelect) {
  const sent = row.sentSubject || row.sentBody
    ? `Subject: ${row.sentSubject || "(thread follow-up, no new subject)"}\n${row.sentBody ?? ""}`
    : "(no sent email available)";
  const prompt = `Prospect: ${row.contactName ?? "unknown"}, ${row.jobTitle ?? "unknown title"} at ${row.companyName ?? "unknown company"}
Channel: ${row.channel ?? "unknown"} · Campaign: ${row.campaignName ?? "unknown"} · Step ${row.sentStep ?? "?"} · Variant ${row.sentVariant ?? "?"}

<their_reply>
${row.replyBody}
</their_reply>

<email_we_sent>
${sent}
</email_we_sent>`;

  const res = await anthropic.beta.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: betaZodOutputFormat(ReviewOutput) },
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
        const review: CopyReview = {
          summary: out.summary,
          hook: out.hook,
          body: out.body,
          cta: out.cta,
          icpFit: out.icp_fit,
          confidence: out.confidence,
          model,
        };
        await db
          .update(replyReviews)
          .set({
            category,
            categorySource: keepHuman ? "human" : "ai",
            isNegative: NEGATIVE_CATEGORIES.includes(category),
            likelyCause: out.likely_cause,
            review,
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
    return { days, ...totals, byCategory, byCause };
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
      top_cause: string | null;
      sample_subject: string | null;
    }>(sql`
      with base as (
        select campaign_name, channel, sent_step, sent_variant, is_negative, category, likely_cause, sent_subject
        from reply_reviews
        where received_at >= ${since} and sent_body is not null
      )
      select campaign_name, max(channel) as channel, sent_step, sent_variant,
             count(*)::int as replies,
             count(*) filter (where is_negative)::int as negative,
             count(*) filter (where category = 'remove_me')::int as remove_me,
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
