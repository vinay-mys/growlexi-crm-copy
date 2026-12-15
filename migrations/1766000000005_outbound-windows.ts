import type { MigrationBuilder } from "node-pg-migrate";

/**
 * outbound windows — Meerkats' preset date ranges (last 7 / 30 / 90 days),
 * stored at each pull so the Outbound overview's dated views have data from
 * the first pull instead of waiting for daily changes to build up.
 *
 * - outbound_campaign_windows: replies and positives per campaign per range
 *   (Master Inbox's reply log, which carries dates).
 * - outbound_platform_windows: emails sent per platform per range (only
 *   Instantly reports sending by date; EmailBison does not).
 * Each pull replaces a range's rows.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable(
    "outbound_campaign_windows",
    {
      campaign_id: { type: "uuid", notNull: true, references: "outbound_campaigns", onDelete: "CASCADE" },
      window: { type: "text", notNull: true }, // 7d · 30d · 90d
      replies: { type: "integer", notNull: true, default: 0 },
      positive_replies: { type: "integer", notNull: true, default: 0 },
      synced_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { constraints: { primaryKey: ["campaign_id", "window"] } },
  );

  pgm.createTable(
    "outbound_platform_windows",
    {
      platform: { type: "text", notNull: true },
      window: { type: "text", notNull: true },
      sent: { type: "integer", notNull: true, default: 0 },
      synced_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { constraints: { primaryKey: ["platform", "window"] } },
  );
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("outbound_platform_windows");
  pgm.dropTable("outbound_campaign_windows");
}
