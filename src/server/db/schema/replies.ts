import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Mirror of migrations/1766000000008_reply-reviews.ts and 1766000000009_reply-rca.ts. */

export const REPLY_CATEGORIES = [
  "remove_me",
  "hostile",
  "not_interested",
  "wrong_person",
  "not_now",
  "positive",
  "auto_reply",
  "other",
] as const;
export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];

/** The categories this app exists for: replies that push back on the outreach. */
export const NEGATIVE_CATEGORIES: readonly ReplyCategory[] = ["remove_me", "hostile", "not_interested", "wrong_person"];

/**
 * The root cause behind a negative reply. Targeting causes (the wrong person was contacted)
 * come first; copy causes only apply when the ICP fit was not poor; the prospect-side ones
 * (timing, has_solution) are reasons copy cannot fix.
 */
export const LIKELY_CAUSES = [
  "wrong_title",
  "wrong_company",
  "wrong_market",
  "bad_data",
  "weak_hook",
  "weak_body",
  "weak_cta",
  "too_many_followups",
  "timing",
  "has_solution",
  "no_copy_issue",
  "unclear",
] as const;
export type LikelyCause = (typeof LIKELY_CAUSES)[number];

export const ICP_FITS = ["good", "poor", "uncertain"] as const;
export type IcpFit = (typeof ICP_FITS)[number];

/** What to change: targeting for poor fit, one copy part, the sequence, or nothing. */
export const RECOMMENDATION_AREAS = ["targeting", "hook", "body", "cta", "sequence", "none"] as const;
export type RecommendationArea = (typeof RECOMMENDATION_AREAS)[number];

export type CopyPart = {
  /** 3 strong, 2 acceptable, 1 weak (only 1 earns a recommendation) */
  score: 1 | 2 | 3;
  finding: string;
  suggestion: string | null;
};

/** One root-cause record per reviewed reply. */
export type RcaReview = {
  summary: string;
  /** the prospect's stated reason, paraphrased; null when they gave none */
  statedReason: string | null;
  /** their exact words for it */
  statedQuote: string | null;
  icp: { fit: IcpFit; rule: string | null; evidence: string };
  /** null when the fit is poor or no sent email is known */
  copy: { hook: CopyPart; body: CopyPart; cta: CopyPart } | null;
  inferredCause: LikelyCause;
  /** why the AI thinks so: a hypothesis, not something the prospect said */
  inferredWhy: string;
  evidence: string[];
  recommendation: { area: RecommendationArea; text: string };
  confidence: number;
  model: string;
};

export const replyReviews = pgTable("reply_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  messageId: text("message_id").notNull().unique(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  contactEmail: text("contact_email").notNull(),
  contactName: text("contact_name"),
  jobTitle: text("job_title"),
  companyName: text("company_name"),
  location: text("location"),
  companyIndustry: text("company_industry"),
  sicCode: text("sic_code"),
  companyEmployees: integer("company_employees"),
  country: text("country"),
  channel: text("channel"),
  campaignName: text("campaign_name"),
  sentStep: integer("sent_step"),
  sentVariant: text("sent_variant"),
  sentSubject: text("sent_subject"),
  sentBody: text("sent_body"),
  replySubject: text("reply_subject"),
  replyBody: text("reply_body").notNull(),
  /** ReplyCategory; null until reviewed. */
  category: text("category"),
  /** "ai" or "human" (a person's choice is never overwritten by the AI). */
  categorySource: text("category_source"),
  isNegative: boolean("is_negative"),
  /** LikelyCause: the inferred root cause */
  likelyCause: text("likely_cause"),
  /** IcpFit */
  icpFit: text("icp_fit"),
  statedReason: text("stated_reason"),
  /** RecommendationArea */
  recommendationArea: text("recommendation_area"),
  review: jsonb("review").$type<RcaReview>(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewError: text("review_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ReplyReview = typeof replyReviews.$inferSelect;
