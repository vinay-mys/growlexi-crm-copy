import { z } from "zod";
import { normalizeSic } from "@/server/services/sic";

/** Query-string boolean: "true"/"1" → true, "false"/"0"/"" → false (z.coerce.boolean treats "false" as true). */
const QueryBool = z.preprocess((v) => (typeof v === "string" ? ["true", "1", "yes"].includes(v.toLowerCase()) : v), z.boolean());
import { CONTACT_STATUSES, DEAL_STAGES, ORG_STAGES, RECORD_TYPES } from "@/server/db/schema/enums";

/** Shared request schemas — single home so route files stay 3-liners. */

const optText = z.string().trim().max(2000).optional().or(z.literal("").transform(() => undefined));
const optUrl = z.string().trim().max(500).optional().or(z.literal("").transform(() => undefined));
const tags = z.array(z.string().trim().min(1).max(40)).max(30);
const address = z
  .object({
    street: z.string().optional(),
    city: z.string().optional(),
    region: z.string().optional(),
    postal: z.string().optional(),
    country: z.string().optional(),
  })
  .optional();

// ── common ───────────────────────────────────────────────────────────────────
export const Pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export const RecordTypeParam = z.enum(RECORD_TYPES);

// ── users ────────────────────────────────────────────────────────────────────
export const UserCreate = z.object({
  name: z.string().trim().min(2),
  email: z.email(),
  role: z.enum(["rep", "manager", "admin"]).default("rep"),
});

// ── organizations ────────────────────────────────────────────────────────────
export const OrganizationCreate = z.object({
  name: z.string().trim().min(1).max(200),
  domain: optText,
  website: optUrl,
  industry: optText,
  employeeRange: optText,
  annualRevenue: z.coerce.number().min(0).optional(),
  linkedinUrl: optUrl,
  phone: optText,
  address,
  description: optText,
  stage: z.enum(ORG_STAGES).default("prospect"),
  source: optText,
  tags: tags.default([]),
  ownerId: z.uuid().nullable().optional(),
});
export const OrganizationUpdate = OrganizationCreate.partial().extend({
  stage: z.enum(ORG_STAGES).optional(),
  tags: tags.optional(),
});
export const OrganizationListQuery = Pagination.extend({
  q: z.string().trim().optional(),
  stage: z.enum(ORG_STAGES).optional(),
  ownerId: z.uuid().optional(),
});

// ── contacts ─────────────────────────────────────────────────────────────────
export const ContactCreate = z.object({
  firstName: z.string().trim().max(100).default(""),
  lastName: z.string().trim().max(100).default(""),
  email: z.email().optional().or(z.literal("").transform(() => undefined)),
  otherEmails: z.array(z.email()).max(10).default([]),
  organizationId: z.uuid().nullable().optional(),
  title: optText,
  phone: optText,
  linkedinUrl: optUrl,
  status: z.enum(CONTACT_STATUSES).default("lead"),
  source: optText,
  tags: tags.default([]),
  ownerId: z.uuid().nullable().optional(),
});
export const ContactUpdate = ContactCreate.partial().extend({
  status: z.enum(CONTACT_STATUSES).optional(),
  tags: tags.optional(),
  otherEmails: z.array(z.email()).max(10).optional(),
});
export const ContactListQuery = Pagination.extend({
  q: z.string().trim().optional(),
  status: z.enum(CONTACT_STATUSES).optional(),
  organizationId: z.uuid().optional(),
  ownerId: z.uuid().optional(),
});

// ── deals ────────────────────────────────────────────────────────────────────
export const DealCreate = z.object({
  name: z.string().trim().min(1).max(200),
  organizationId: z.uuid().nullable().optional(),
  primaryContactId: z.uuid().nullable().optional(),
  stage: z.enum(DEAL_STAGES).default("discovery"),
  amount: z.coerce.number().min(0).optional(),
  currency: z.string().trim().length(3).default("USD"),
  probability: z.coerce.number().int().min(0).max(100).optional(),
  expectedCloseDate: z.iso.date().optional().or(z.literal("").transform(() => undefined)),
  description: optText,
  tags: tags.default([]),
  ownerId: z.uuid().nullable().optional(),
});
export const DealUpdate = DealCreate.partial().extend({
  stage: z.enum(DEAL_STAGES).optional(),
  tags: tags.optional(),
  currency: z.string().trim().length(3).optional(),
  lostReason: optText,
});
export const DealStageChange = z.object({
  stage: z.enum(DEAL_STAGES),
  lostReason: optText,
});
export const DealListQuery = Pagination.extend({
  q: z.string().trim().optional(),
  stage: z.enum(DEAL_STAGES).optional(),
  organizationId: z.uuid().optional(),
  ownerId: z.uuid().optional(),
  view: z.enum(["board", "table"]).default("board"),
});

// ── activities & tasks ───────────────────────────────────────────────────────
export const ActivityCreate = z.object({
  recordType: RecordTypeParam,
  recordId: z.uuid(),
  kind: z.enum(["note", "call", "email"]).default("note"),
  body: z.string().trim().min(1).max(10_000),
  occurredAt: z.coerce.date().optional(),
});
export const TaskCreate = z.object({
  title: z.string().trim().min(1).max(300),
  recordType: RecordTypeParam.optional(),
  recordId: z.uuid().optional(),
  meetingId: z.uuid().optional(),
  dueDate: z.iso.date().optional().or(z.literal("").transform(() => undefined)),
  ownerId: z.uuid().optional(),
});
export const TaskListQuery = Pagination.extend({
  filter: z.enum(["open", "overdue", "done"]).default("open"),
  ownerId: z.uuid().optional(),
  mine: QueryBool.optional(),
});
export const TaskUpdate = z.object({
  done: z.boolean().optional(),
  title: z.string().trim().min(1).max(300).optional(),
  dueDate: z.iso.date().nullable().optional(),
  ownerId: z.uuid().nullable().optional(),
});

// ── meetings ─────────────────────────────────────────────────────────────────
export const MeetingListQuery = Pagination.extend({
  q: z.string().trim().optional(),
  when: z.enum(["upcoming", "past", "all"]).default("past"),
  source: z.enum(["fathom", "google_calendar", "manual"]).optional(),
  unmatched: QueryBool.optional(),
  ownerId: z.uuid().optional(),
});
export const MeetingUpdate = z.object({
  dealId: z.uuid().nullable().optional(),
  organizationId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(300).optional(),
});
export const AttendeeLink = z.object({
  email: z.email(),
  /** Link to an existing contact, or create one from the attendee. */
  contactId: z.uuid().optional(),
  create: z
    .object({ firstName: z.string().trim().optional(), lastName: z.string().trim().optional(), organizationId: z.uuid().nullable().optional() })
    .optional(),
});

/**
 * Normalised meeting payload — what Meerkats automations POST to
 * /api/v1/external/meetings. Field names follow Fathom's Meeting object so a
 * Fathom webhook body can be forwarded as-is (`provider: "fathom"`), and a
 * Google Calendar event maps onto the same shape (`provider: "google_calendar"`).
 */
const invitee = z.object({
  name: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  email_domain: z.string().nullable().optional(),
  is_external: z.boolean().nullable().optional(),
});
export const MeetingIngest = z
  .object({
    provider: z.enum(["fathom", "google_calendar", "manual"]).default("fathom"),
    // Fathom identity
    recording_id: z.union([z.number(), z.string()]).optional(),
    // Google Calendar identity (or link from a Fathom recording to its event)
    calendar_event_id: z.string().optional(),
    title: z.string().nullable().optional(),
    meeting_title: z.string().nullable().optional(),
    status: z.enum(["scheduled", "completed", "cancelled"]).optional(),
    scheduled_start_time: z.string().nullable().optional(),
    scheduled_end_time: z.string().nullable().optional(),
    recording_start_time: z.string().nullable().optional(),
    recording_end_time: z.string().nullable().optional(),
    meeting_url: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    share_url: z.string().nullable().optional(),
    recorded_by: z
      .object({ name: z.string().nullable().optional(), email: z.string().nullable().optional() })
      .nullable()
      .optional(),
    organizer_email: z.string().nullable().optional(),
    calendar_invitees: z.array(invitee).default([]),
    default_summary: z.object({ markdown_formatted: z.string().nullable().optional() }).nullable().optional(),
    transcript: z
      .array(
        z.object({
          speaker: z
            .object({ display_name: z.string().nullable().optional(), matched_calendar_invitee_email: z.string().nullable().optional() })
            .nullable()
            .optional(),
          text: z.string(),
          timestamp: z.string().nullable().optional(),
        }),
      )
      .nullable()
      .optional(),
    action_items: z
      .array(
        z.object({
          description: z.string(),
          completed: z.boolean().nullable().optional(),
          recording_playback_url: z.string().nullable().optional(),
          assignee: z.object({ name: z.string().nullable().optional(), email: z.string().nullable().optional() }).nullable().optional(),
        }),
      )
      .nullable()
      .optional(),
  })
  .passthrough();
export type MeetingIngestInput = z.infer<typeof MeetingIngest>;

export const ExternalUpcomingQuery = z.object({
  withinMinutes: z.coerce.number().int().min(1).max(7 * 24 * 60).default(60),
  /** Only meetings whose reminder has not been marked sent. */
  unreminded: QueryBool.default(true),
});
export const ExternalTaskPost = TaskCreate.extend({ source: z.string().trim().max(40).default("automation") });
export const ExternalActivityPost = ActivityCreate.extend({ authorEmail: z.email().optional() });

// ── outbound (agency view) ───────────────────────────────────────────────────
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const platform = z.string().trim().toLowerCase().min(1).max(40);
const email = z.string().trim().toLowerCase().email().max(320);

/** "all" = lifetime: the Meerkats pull's campaign totals, or every pushed day. */
export const OUTBOUND_RANGES = ["all", "7d", "30d", "90d", "custom"] as const;
export const OUTBOUND_SORTS = ["delivered", "replies", "positive", "rate"] as const;

export const OutboundQuery = z.object({
  range: z.enum(OUTBOUND_RANGES).default("all"),
  from: isoDay.optional(),
  to: isoDay.optional(),
  /** organization id, or "unassigned" for campaigns with no client yet */
  client: z.string().trim().max(64).optional().or(z.literal("").transform(() => undefined)),
  platform: platform.optional().or(z.literal("").transform(() => undefined)),
  /** Campaign table order; "rate" ranks reply rate among campaigns with real volume. */
  sort: z.enum(OUTBOUND_SORTS).default("delivered"),
});

/** Meerkats flow → CRM: campaigns (+ optional client hint and daily stats). */
export const OutboundCampaignsPush = z.object({
  platform,
  campaigns: z
    .array(
      z.object({
        externalId: z.string().trim().min(1).max(200),
        name: z.string().trim().min(1).max(300),
        status: z.string().trim().max(40).optional(),
        /** matched to an existing organization by domain, then by name — never auto-created */
        client: z.object({ domain: z.string().trim().max(200).optional(), name: z.string().trim().max(300).optional() }).optional(),
        daily: z
          .array(
            z.object({
              day: isoDay,
              sent: z.number().int().min(0).default(0),
              delivered: z.number().int().min(0).default(0),
              replies: z.number().int().min(0).default(0),
              positiveReplies: z.number().int().min(0).default(0),
            }),
          )
          .max(400)
          .default([]),
      }),
    )
    .min(1)
    .max(200),
});

export const OutboundRepliesPush = z.object({
  platform,
  replies: z
    .array(
      z.object({
        campaignExternalId: z.string().trim().min(1).max(200),
        externalId: z.string().trim().min(1).max(300),
        prospectEmail: email,
        prospectName: z.string().trim().max(300).optional(),
        prospectCompany: z.string().trim().max(300).optional(),
        receivedAt: z.coerce.date(),
        sentiment: z.string().trim().toLowerCase().max(40).optional(),
        isPositive: z.boolean().optional(),
        snippet: z.string().max(2000).optional(),
        /** when someone answered it (platform-side); null/absent = still awaiting */
        respondedAt: z.coerce.date().nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
});

export const OutboundLeadsPush = z.object({
  platform,
  leads: z
    .array(
      z.object({
        campaignExternalId: z.string().trim().min(1).max(200),
        email,
        name: z.string().trim().max(300).optional(),
        company: z.string().trim().max(300).optional(),
        firstContactedAt: z.coerce.date().optional(),
      }),
    )
    .min(1)
    .max(1000),
});

export const CampaignClientUpdate = z.object({ clientId: z.uuid().nullable() });

export const ActionListQuery = OutboundQuery.pick({ client: true, platform: true }).extend({
  status: z.enum(["open", "resolved", "dismissed"]).default("open"),
  campaign: z.uuid().optional().or(z.literal("").transform(() => undefined)),
  kind: z.enum(["positive_reply_awaiting", "duplicate_outreach", "performance_decline", "inbox_label"]).optional().or(z.literal("").transform(() => undefined)),
});

export const ActionUpdate = z.object({ status: z.enum(["open", "resolved", "dismissed"]) });
export const ActionInvestigate = z.object({ question: z.string().trim().max(2000).optional(), model: z.string().max(120).optional() });

// ── CRM sync (Meerkats flow → CRM: organizations, contacts, deals) ──────────
/** The system a record was synced from ("apollo", "hubspot", …) — part of its external key. */
const syncSource = z.string().trim().toLowerCase().min(1).max(40);
const externalId = z.string().trim().min(1).max(200);
const syncText = (max: number) => z.string().trim().max(max).optional().nullable().or(z.literal("").transform(() => undefined));
/** Maps a sync owner to a CRM user by email; unknown emails leave the record unowned. */
const ownerEmail = z.string().trim().toLowerCase().email().max(320).optional().nullable();

/** Points at an organization already in the CRM (or earlier in the same push). */
const OrgRef = z.object({ externalId: externalId.optional(), domain: syncText(200), name: syncText(200) });
/** Points at a contact already in the CRM (or earlier in the same push). */
const ContactRef = z.object({ externalId: externalId.optional(), email: z.string().trim().toLowerCase().email().max(320).optional() });

/**
 * Match order: (source, externalId) → domain → create. On a match only EMPTY
 * fields are filled, so edits made in the CRM always win.
 */
export const ExternalOrganizationsPush = z.object({
  source: syncSource,
  organizations: z
    .array(
      z.object({
        externalId: externalId.optional(),
        name: z.string().trim().min(1).max(200),
        domain: syncText(200),
        website: syncText(500),
        industry: syncText(200),
        employeeRange: syncText(40),
        annualRevenue: z.coerce.number().min(0).optional().nullable(),
        linkedinUrl: syncText(500),
        phone: syncText(60),
        address,
        description: syncText(2000),
        tags: tags.optional(),
        ownerEmail,
      }),
    )
    .min(1)
    .max(200),
});

/**
 * Match order: (source, externalId) → email (primary or alias) → create.
 * On a match only EMPTY fields are filled. The organization comes from
 * `organization`, else from the email's company domain.
 */
export const ExternalContactsPush = z.object({
  source: syncSource,
  contacts: z
    .array(
      z.object({
        externalId: externalId.optional(),
        email: z.string().trim().toLowerCase().email().max(320).optional().or(z.literal("").transform(() => undefined)),
        firstName: z.string().trim().max(100).optional(),
        lastName: z.string().trim().max(100).optional(),
        title: syncText(200),
        phone: syncText(60),
        linkedinUrl: syncText(500),
        status: z.enum(CONTACT_STATUSES).optional(),
        organization: OrgRef.optional(),
        tags: tags.optional(),
        ownerEmail,
      }),
    )
    .min(1)
    .max(500),
});

/**
 * Deals match on (source, externalId) only. The source system owns a synced
 * deal's name, stage, amount and close date: they are updated on every push
 * (a stage change emits crm.deal.stage_changed); other fields are fill-only.
 */
export const ExternalDealsPush = z.object({
  source: syncSource,
  deals: z
    .array(
      z.object({
        externalId,
        name: z.string().trim().min(1).max(200),
        stage: z.enum(DEAL_STAGES).optional(),
        amount: z.coerce.number().min(0).optional().nullable(),
        currency: z.string().trim().length(3).optional(),
        probability: z.coerce.number().int().min(0).max(100).optional().nullable(),
        expectedCloseDate: z.iso.date().optional().nullable(),
        lostReason: syncText(500),
        description: syncText(2000),
        organization: OrgRef.optional(),
        primaryContact: ContactRef.optional(),
        tags: tags.optional(),
        ownerEmail,
      }),
    )
    .min(1)
    .max(200),
});

// ── reply reviews (negative replies + the copy that caused them) ────────────
const replyCategory = z.enum(["remove_me", "hostile", "not_interested", "wrong_person", "not_now", "positive", "auto_reply", "other"]);
const optLong = (max: number) => z.string().max(max).nullable().optional();

/** Meerkats flow → CRM: rows of fct_reply_sent_copy (one per prospect reply). */
/**
 * Meerkats flows can only post the mart's rows as they come (snake_case
 * columns of fct_reply_sent_copy, under `rows`), so that shape is mapped
 * here. Rows with no message id, email or reply text are dropped.
 */
const MART_COLUMNS: Record<string, string> = {
  message_id: "messageId",
  received_at: "receivedAt",
  contact_email: "contactEmail",
  from_name: "contactName",
  job_title: "jobTitle",
  company_name: "companyName",
  location: "location",
  industry: "companyIndustry",
  employee_count: "companyEmployees",
  sic_code: "sicCode",
  sic_codes: "sicCode",
  organization_sic_codes: "sicCode",
  country: "country",
  channel: "channel",
  campaign_name: "campaignName",
  sent_step_number: "sentStep",
  sent_variant: "sentVariant",
  sent_subject: "sentSubject",
  sent_body: "sentBody",
  reply_subject: "replySubject",
  reply_body: "replyBody",
};

function fromMartRows(input: unknown): unknown {
  if (!input || typeof input !== "object" || !Array.isArray((input as { rows?: unknown }).rows)) return input;
  const replies = ((input as { rows: Record<string, unknown>[] }).rows)
    .map((row) => {
      const out: Record<string, unknown> = {};
      for (const [col, key] of Object.entries(MART_COLUMNS)) {
        const v = row[col];
        if (v == null && out[key] != null) continue;
        out[key] = v === "" ? null : v;
      }
      if (out.sentVariant != null) out.sentVariant = String(out.sentVariant);
      return out;
    })
    .filter((r) => r.messageId && r.contactEmail && typeof r.replyBody === "string" && r.replyBody.trim());
  return { replies };
}

export const ReplyReviewsPush = z.preprocess(fromMartRows, z.object({
  replies: z
    .array(
      z.object({
        messageId: z.string().trim().min(1).max(300),
        receivedAt: z.coerce.date(),
        contactEmail: email,
        contactName: optLong(300),
        jobTitle: optLong(300),
        companyName: optLong(300),
        location: optLong(300),
        companyIndustry: optLong(200),
        sicCode: z.preprocess(normalizeSic, z.string().nullable()).optional(),
        companyEmployees: z.coerce.number().int().min(0).max(10_000_000).nullable().optional(),
        country: optLong(100),
        channel: optLong(40),
        campaignName: optLong(300),
        sentStep: z.coerce.number().int().min(0).max(50).nullable().optional(),
        sentVariant: optLong(20),
        sentSubject: optLong(2000),
        sentBody: optLong(20000),
        replySubject: optLong(2000),
        replyBody: z.string().min(1).max(20000),
      }),
    )
    .min(1)
    .max(500),
}));

export const ReplyReviewListQuery = z.object({
  view: z.enum(["negative", "all", "unreviewed"]).default("negative"),
  category: replyCategory.optional().or(z.literal("").transform(() => undefined)),
  cause: z.string().trim().max(40).optional().or(z.literal("").transform(() => undefined)),
  icp: z.enum(["good", "poor", "uncertain"]).optional().or(z.literal("").transform(() => undefined)),
  area: z.enum(["targeting", "hook", "body", "cta", "sequence", "none"]).optional().or(z.literal("").transform(() => undefined)),
  campaign: z.string().trim().max(300).optional().or(z.literal("").transform(() => undefined)),
  channel: z.string().trim().max(40).optional().or(z.literal("").transform(() => undefined)),
  days: z.coerce.number().int().min(1).max(365).default(30),
  q: z.string().trim().max(200).optional().or(z.literal("").transform(() => undefined)),
  page: z.coerce.number().int().min(1).default(1),
});

export const ReplyCategoryUpdate = z.object({ category: replyCategory });

export const ReplyReviewRun = z.object({
  /** review these replies again (else the next unreviewed batch) */
  ids: z.array(z.string().uuid()).max(50).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
