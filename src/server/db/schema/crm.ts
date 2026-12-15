import { date, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { contactStatus, dealStage, orgStage } from "./enums";
import { users } from "./users";

/** Mirror of migrations/1766000000001_crm-core.ts (organizations, contacts, deals)
 *  + 1766000000003_crm-external-ids.ts (external_source / external_id on all three). */

export type Address = { street?: string; city?: string; region?: string; postal?: string; country?: string };

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Lowercased, no www — used to attach unknown meeting attendees. */
  domain: text("domain"),
  website: text("website"),
  industry: text("industry"),
  employeeRange: text("employee_range"),
  annualRevenue: numeric("annual_revenue", { precision: 14, scale: 2 }),
  linkedinUrl: text("linkedin_url"),
  phone: text("phone"),
  address: jsonb("address").$type<Address>(),
  description: text("description"),
  stage: orgStage("stage").notNull().default("prospect"),
  /** Who set the stage: "apollo" (Meerkats pull) or "crm" (a person). A CRM edit wins. */
  stageSource: text("stage_source"),
  source: text("source"),
  tags: text("tags").array().notNull().default([]),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  /** System the record was synced from ("apollo"…) and its id there; unique together. */
  externalSource: text("external_source"),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  /** Primary email, lowercased — THE meeting match key. */
  email: text("email"),
  otherEmails: text("other_emails").array().notNull().default([]),
  title: text("title"),
  phone: text("phone"),
  linkedinUrl: text("linkedin_url"),
  status: contactStatus("status").notNull().default("lead"),
  source: text("source"),
  tags: text("tags").array().notNull().default([]),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  lastMetAt: timestamp("last_met_at", { withTimezone: true }),
  nextMeetingAt: timestamp("next_meeting_at", { withTimezone: true }),
  /** System the record was synced from ("apollo"…) and its id there; unique together. */
  externalSource: text("external_source"),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deals = pgTable("deals", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  primaryContactId: uuid("primary_contact_id").references(() => contacts.id, { onDelete: "set null" }),
  stage: dealStage("stage").notNull().default("discovery"),
  amount: numeric("amount", { precision: 14, scale: 2 }),
  currency: text("currency").notNull().default("USD"),
  probability: integer("probability"),
  expectedCloseDate: date("expected_close_date"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  lostReason: text("lost_reason"),
  description: text("description"),
  tags: text("tags").array().notNull().default([]),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  /** System the record was synced from ("apollo"…) and its id there; unique together. */
  externalSource: text("external_source"),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Organization = typeof organizations.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Deal = typeof deals.$inferSelect;
