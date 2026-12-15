import type { MigrationBuilder } from "node-pg-migrate";

/**
 * crm-external-ids — link organizations, contacts and deals to the record they
 * came from in another system (Apollo, HubSpot, …), so the external sync
 * endpoints (/api/v1/external/{organizations,contacts,deals}) can upsert
 * idempotently. `external_source` is the system ("apollo"), `external_id` its id.
 * Organizations and contacts still match on domain / email when no id is known;
 * deals have no natural key, so they match on this pair only.
 */
const TABLES = ["organizations", "contacts", "deals"] as const;

export async function up(pgm: MigrationBuilder): Promise<void> {
  for (const table of TABLES) {
    pgm.addColumns(table, {
      external_source: { type: "text" },
      external_id: { type: "text" },
    });
    pgm.createIndex(table, ["external_source", "external_id"], {
      unique: true,
      where: "external_id IS NOT NULL",
      name: `${table}_external_uniq`,
    });
  }
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  for (const table of TABLES) {
    pgm.dropIndex(table, ["external_source", "external_id"], { name: `${table}_external_uniq` });
    pgm.dropColumns(table, ["external_source", "external_id"]);
  }
}
