import { z } from "zod";

/**
 * APPLICATION EVENT CATALOG — the single registry of every event this app
 * emits. Automations bind to these keys (they surface in Otter's
 * bindable-events list once observed), so this file IS the trigger
 * vocabulary of the platform.
 *
 * Rules:
 *  - events are emitted from SERVICES only (never DB triggers)
 *  - every emit is validated against its schema here — malformed events
 *    cannot leave the app
 *  - keys follow crm.<entity>.<action> (matches Otter's event_key format)
 */

const uuid = z.uuid();

export const EVENT_CATALOG = {
  "crm.organization.created": {
    description: "A new organization (account) was added — manually, by import, or from a meeting attendee's domain",
    schema: z.object({ organizationId: uuid, name: z.string(), domain: z.string().nullable().optional(), source: z.string().nullable().optional(), ownerId: uuid.nullable().optional() }),
  },
  "crm.organization.stage_changed": {
    description: "An organization moved stage (prospect/engaged/customer/churned/partner)",
    schema: z.object({ organizationId: uuid, from: z.string(), to: z.string() }),
  },
  "crm.contact.created": {
    description: "A new contact was added (manual, import, or auto-created from a meeting attendee)",
    schema: z.object({
      contactId: uuid,
      email: z.string().nullable().optional(),
      name: z.string(),
      organizationId: uuid.nullable().optional(),
      source: z.string().nullable().optional(),
      ownerId: uuid.nullable().optional(),
    }),
  },
  "crm.deal.created": {
    description: "A new deal entered the pipeline",
    schema: z.object({ dealId: uuid, name: z.string(), stage: z.string(), amount: z.number().nullable(), currency: z.string(), organizationId: uuid.nullable().optional(), ownerId: uuid.nullable().optional() }),
  },
  "crm.deal.stage_changed": {
    description: "A deal moved stage (discovery → qualified → proposal → negotiation → won/lost)",
    schema: z.object({ dealId: uuid, from: z.string(), to: z.string(), amount: z.number().nullable(), lostReason: z.string().nullable().optional(), ownerId: uuid.nullable().optional() }),
  },
  "crm.meeting.scheduled": {
    description: "An upcoming customer meeting was synced from Google Calendar — use it for prep briefs and reminders",
    schema: z.object({
      meetingId: uuid,
      title: z.string(),
      scheduledStart: z.string().nullable(),
      hostEmail: z.string().nullable().optional(),
      organizationId: uuid.nullable().optional(),
      contactIds: z.array(uuid),
      externalEmails: z.array(z.string()),
    }),
  },
  "crm.meeting.ingested": {
    description: "A recorded meeting (Fathom notes, summary, action items) was matched to contacts by attendee email",
    schema: z.object({
      meetingId: uuid,
      source: z.string(),
      title: z.string(),
      hostEmail: z.string().nullable().optional(),
      organizationId: uuid.nullable().optional(),
      dealId: uuid.nullable().optional(),
      contactIds: z.array(uuid),
      unmatchedEmails: z.array(z.string()),
      hasSummary: z.boolean(),
      actionItemCount: z.number(),
    }),
  },
  "crm.meeting.unmatched_attendees": {
    description: "A meeting had external attendees with no matching contact — review or auto-create them",
    schema: z.object({ meetingId: uuid, emails: z.array(z.string()) }),
  },
  "crm.task.created": {
    description: "A follow-up task was created (manual, from a Fathom action item, or by an automation)",
    schema: z.object({ taskId: uuid, title: z.string(), ownerId: uuid.nullable().optional(), dueDate: z.string().nullable().optional(), source: z.string(), meetingId: uuid.nullable().optional() }),
  },
  "crm.activity.logged": {
    description: "A note, call or email was logged on an organization, contact or deal",
    schema: z.object({ activityId: uuid, recordType: z.enum(["organization", "contact", "deal"]), recordId: uuid, kind: z.string(), authorId: uuid.nullable().optional() }),
  },
  "crm.action_item.created": {
    description: "The Action Centre flagged an outbound exception — a positive reply awaiting response, duplicate outreach, or a campaign performance decline",
    schema: z.object({
      actionId: uuid,
      kind: z.enum(["positive_reply_awaiting", "duplicate_outreach", "performance_decline", "inbox_label"]),
      priority: z.enum(["high", "medium", "low"]),
      clientId: uuid.nullable().optional(),
      campaignId: uuid.nullable().optional(),
      prospectEmail: z.string().nullable().optional(),
      source: z.string().nullable().optional(),
      issue: z.string(),
      recommendedAction: z.string(),
    }),
  },
} as const;

export type CrmEventKey = keyof typeof EVENT_CATALOG;

export const EVENT_KEYS = Object.keys(EVENT_CATALOG) as CrmEventKey[];

export function validateEventPayload(key: CrmEventKey, payload: unknown): Record<string, unknown> {
  const entry = EVENT_CATALOG[key];
  const parsed = entry.schema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(
      `Event payload for '${key}' failed catalog validation: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    );
  }
  return parsed.data as Record<string, unknown>;
}
