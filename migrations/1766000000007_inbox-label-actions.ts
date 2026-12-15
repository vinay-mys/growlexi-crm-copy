import type { MigrationBuilder } from "node-pg-migrate";

/**
 * action_kind 'inbox_label' — Action Centre items from Master Inbox reply
 * labels ("Human in the loop", "Activated"), one per label and inbox per week,
 * created by the Meerkats pull from label counts.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addTypeValue("action_kind", "inbox_label", { ifNotExists: true });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  // Postgres can't drop an enum value: remove its rows, then rebuild the type without it.
  pgm.sql(`delete from action_items where kind = 'inbox_label'`);
  pgm.sql(`alter type action_kind rename to action_kind_old`);
  pgm.createType("action_kind", ["positive_reply_awaiting", "duplicate_outreach", "performance_decline"]);
  pgm.sql(`alter table action_items alter column kind type action_kind using kind::text::action_kind`);
  pgm.dropType("action_kind_old");
}
