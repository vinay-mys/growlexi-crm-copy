import { boolean, date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { actionKind, actionPriority, actionStatus } from "./enums";
import { organizations } from "./crm";
import { users } from "./users";

/** Mirror of migrations/1766000000002_outbound.ts, 1766000000004_meerkats-pull.ts and 1766000000005_outbound-windows.ts. */

export const outboundCampaigns = pgTable("outbound_campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  platform: text("platform").notNull(),
  externalId: text("external_id").notNull(),
  name: text("name").notNull(),
  status: text("status"),
  clientId: uuid("client_id").references(() => organizations.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const outboundCampaignDaily = pgTable(
  "outbound_campaign_daily",
  {
    campaignId: uuid("campaign_id").notNull().references(() => outboundCampaigns.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    sent: integer("sent").notNull().default(0),
    delivered: integer("delivered").notNull().default(0),
    replies: integer("replies").notNull().default(0),
    positiveReplies: integer("positive_replies").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.day] })],
);

/** Latest LIFETIME totals per campaign from the Meerkats pull; each pull adds the change to outbound_campaign_daily. */
export const outboundCampaignTotals = pgTable("outbound_campaign_totals", {
  campaignId: uuid("campaign_id").primaryKey().references(() => outboundCampaigns.id, { onDelete: "cascade" }),
  sent: integer("sent").notNull().default(0),
  delivered: integer("delivered").notNull().default(0),
  replies: integer("replies").notNull().default(0),
  positiveReplies: integer("positive_replies").notNull().default(0),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Replies and positives per campaign for Meerkats' preset ranges (7d · 30d · 90d), replaced at each pull. */
export const outboundCampaignWindows = pgTable(
  "outbound_campaign_windows",
  {
    campaignId: uuid("campaign_id").notNull().references(() => outboundCampaigns.id, { onDelete: "cascade" }),
    window: text("window").notNull(),
    replies: integer("replies").notNull().default(0),
    positiveReplies: integer("positive_replies").notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.window] })],
);

/** Emails sent per platform for Meerkats' preset ranges (only Instantly reports sending by date). */
export const outboundPlatformWindows = pgTable(
  "outbound_platform_windows",
  {
    platform: text("platform").notNull(),
    window: text("window").notNull(),
    sent: integer("sent").notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.window] })],
);

/** One row per Meerkats pull (schedule or manual), with its counts or error. */
export const meerkatsPullRuns = pgTable("meerkats_pull_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  trigger: text("trigger").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  status: text("status").notNull().default("running"),
  stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
  error: text("error"),
});

export const outboundReplies = pgTable("outbound_replies", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().references(() => outboundCampaigns.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  prospectEmail: text("prospect_email").notNull(),
  prospectName: text("prospect_name"),
  prospectCompany: text("prospect_company"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  sentiment: text("sentiment"),
  isPositive: boolean("is_positive").notNull().default(false),
  snippet: text("snippet"),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const outboundLeads = pgTable(
  "outbound_leads",
  {
    campaignId: uuid("campaign_id").notNull().references(() => outboundCampaigns.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    company: text("company"),
    firstContactedAt: timestamp("first_contacted_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.email] })],
);

export type Investigation = { answer: string; model?: string | null; at: string; by?: string | null };

export const actionItems = pgTable("action_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: actionKind("kind").notNull(),
  priority: actionPriority("priority").notNull(),
  status: actionStatus("status").notNull().default("open"),
  dedupeKey: text("dedupe_key").notNull().unique(),
  clientId: uuid("client_id").references(() => organizations.id, { onDelete: "set null" }),
  campaignId: uuid("campaign_id").references(() => outboundCampaigns.id, { onDelete: "cascade" }),
  replyId: uuid("reply_id").references(() => outboundReplies.id, { onDelete: "cascade" }),
  prospectEmail: text("prospect_email"),
  prospectName: text("prospect_name"),
  source: text("source"),
  issue: text("issue").notNull(),
  recommendedAction: text("recommended_action").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  investigation: jsonb("investigation").$type<Investigation>(),
});

export type OutboundCampaign = typeof outboundCampaigns.$inferSelect;
export type ActionCentreItem = typeof actionItems.$inferSelect;
