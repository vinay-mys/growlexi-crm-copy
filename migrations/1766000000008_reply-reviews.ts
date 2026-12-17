import type { MigrationBuilder } from "node-pg-migrate";

/**
 * reply_reviews — one row per prospect reply (Master Inbox), pushed from Meerkats'
 * fct_reply_sent_copy mart, with the email copy it was answering. GrowLexi's own
 * categorisation (AI first, a person can override) and the AI's copy review
 * (hook, body, CTA, ICP fit, likely cause) live here; Master Inbox labels are
 * not used.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("reply_reviews", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    message_id: { type: "text", notNull: true, unique: true },
    received_at: { type: "timestamptz", notNull: true },
    contact_email: { type: "text", notNull: true },
    contact_name: { type: "text" },
    job_title: { type: "text" },
    company_name: { type: "text" },
    channel: { type: "text" },
    campaign_name: { type: "text" },
    sent_step: { type: "integer" },
    sent_variant: { type: "text" },
    sent_subject: { type: "text" },
    sent_body: { type: "text" },
    reply_subject: { type: "text" },
    reply_body: { type: "text", notNull: true },
    category: { type: "text" },
    category_source: { type: "text" },
    is_negative: { type: "boolean" },
    likely_cause: { type: "text" },
    review: { type: "jsonb" },
    reviewed_at: { type: "timestamptz" },
    review_error: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("reply_reviews", "received_at");
  pgm.createIndex("reply_reviews", ["is_negative", "received_at"]);
  pgm.createIndex("reply_reviews", "campaign_name");
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("reply_reviews");
}
