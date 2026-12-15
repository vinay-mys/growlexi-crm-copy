import type { MigrationBuilder } from "node-pg-migrate";

/**
 * meerkats pull — the CRM reads what Meerkats' public API exposes with the
 * project key (metric totals only: no record-level reads exist there).
 *
 * - outbound_campaign_totals: the latest LIFETIME totals per campaign as the
 *   source reports them. Each pull adds the change since the previous one to
 *   outbound_campaign_daily (on the pull's day), so daily history builds up.
 * - meerkats_pull_runs: one row per pull, with its counts or error.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("outbound_campaign_totals", {
    campaign_id: { type: "uuid", primaryKey: true, references: "outbound_campaigns", onDelete: "CASCADE" },
    sent: { type: "integer", notNull: true, default: 0 },
    delivered: { type: "integer", notNull: true, default: 0 },
    replies: { type: "integer", notNull: true, default: 0 },
    positive_replies: { type: "integer", notNull: true, default: 0 },
    synced_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("meerkats_pull_runs", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    trigger: { type: "text", notNull: true }, // schedule · manual
    started_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    finished_at: { type: "timestamptz" },
    status: { type: "text", notNull: true, default: "running" }, // running · ok · failed
    stats: { type: "jsonb", notNull: true, default: "{}" },
    error: { type: "text" },
  });
  pgm.createIndex("meerkats_pull_runs", ["started_at"]);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("meerkats_pull_runs");
  pgm.dropTable("outbound_campaign_totals");
}
