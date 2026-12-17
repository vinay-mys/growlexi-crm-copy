import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Mirror of migrations/1766000000008_reply-reviews.ts. */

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

export const LIKELY_CAUSES = [
  "wrong_hook",
  "poor_icp_fit",
  "weak_body",
  "pushy_cta",
  "too_many_followups",
  "list_quality",
  "unclear",
] as const;
export type LikelyCause = (typeof LIKELY_CAUSES)[number];

/** The AI's review of the sent copy, one short sentence each. */
export type CopyReview = {
  summary: string;
  hook: string | null;
  body: string | null;
  cta: string | null;
  icpFit: string | null;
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
  likelyCause: text("likely_cause"),
  review: jsonb("review").$type<CopyReview>(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewError: text("review_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ReplyReview = typeof replyReviews.$inferSelect;
