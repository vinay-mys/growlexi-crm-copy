import type { MigrationBuilder } from "node-pg-migrate";

/**
 * The company's SIC code (from Apollo, when Meerkats sends it). Apollo's industry field is
 * empty for this project, so the app names the industry from the SIC code instead.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addColumns("reply_reviews", { sic_code: { type: "text" } });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropColumns("reply_reviews", ["sic_code"]);
}
