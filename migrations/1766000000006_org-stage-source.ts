import type { MigrationBuilder } from "node-pg-migrate";

/**
 * organizations.stage_source — who set the stage: "apollo" (the Meerkats pull,
 * from Apollo's contact stages) or "crm" (a person in the CRM). The pull only
 * changes stages it set itself or that nobody has touched, so a CRM edit wins.
 * Null = never set by either (the default "prospect").
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addColumn("organizations", { stage_source: { type: "text" } });
  pgm.addConstraint("organizations", "organizations_stage_source_check", { check: "stage_source in ('apollo', 'crm')" });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropConstraint("organizations", "organizations_stage_source_check");
  pgm.dropColumn("organizations", "stage_source");
}
