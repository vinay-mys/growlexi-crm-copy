/**
 * Drizzle schema = TYPE MIRROR of migrations/ (node-pg-migrate owns DDL).
 * After any migration merges, update the matching file here in the same PR.
 * `npm run db:check` fails CI on drift. See docs/PLAN.md §2.4.
 */
export * from "./enums";
export * from "./users";
export * from "./crm";
export * from "./meetings";
export * from "./system";
export * from "./outbound";
export * from "./replies";
