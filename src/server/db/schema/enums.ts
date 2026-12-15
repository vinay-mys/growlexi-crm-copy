import { pgEnum } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["rep", "manager", "admin"]);
export const recordType = pgEnum("record_type", ["organization", "contact", "deal"]);
export const orgStage = pgEnum("org_stage", ["prospect", "engaged", "customer", "churned", "partner"]);
export const contactStatus = pgEnum("contact_status", ["lead", "active", "customer", "inactive"]);
export const dealStage = pgEnum("deal_stage", ["discovery", "qualified", "proposal", "negotiation", "won", "lost"]);
export const meetingSource = pgEnum("meeting_source", ["fathom", "google_calendar", "manual"]);
export const meetingStatus = pgEnum("meeting_status", ["scheduled", "completed", "cancelled"]);
export const activityKind = pgEnum("activity_kind", ["note", "call", "email"]);

export const ORG_STAGES = orgStage.enumValues;
export const CONTACT_STATUSES = contactStatus.enumValues;
export const DEAL_STAGES = dealStage.enumValues;
export const RECORD_TYPES = recordType.enumValues;
export type RecordType = (typeof RECORD_TYPES)[number];
export type DealStage = (typeof DEAL_STAGES)[number];
export type OrgStage = (typeof ORG_STAGES)[number];
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const actionKind = pgEnum("action_kind", ["positive_reply_awaiting", "duplicate_outreach", "performance_decline", "inbox_label"]);
export const actionPriority = pgEnum("action_priority", ["high", "medium", "low"]);
export const actionStatus = pgEnum("action_status", ["open", "resolved", "dismissed"]);
export const ACTION_KINDS = actionKind.enumValues;
export const ACTION_STATUSES = actionStatus.enumValues;
export type ActionKind = (typeof ACTION_KINDS)[number];
