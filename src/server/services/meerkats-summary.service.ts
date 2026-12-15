import { otterMetrics } from "@/server/otter/metrics";

/**
 * Account-level aggregates from Meerkats (POST /metrics/query, project key)
 * for the dashboard cards: sending, replies, opportunities, prospecting and
 * mailboxes across Instantly, EmailBison, Master Inbox and Apollo.
 *
 * One query per mart (Meerkats can't mix marts unless grouping by time), all
 * in parallel. A failed group comes back null so the rest still show. The
 * result is kept for 10 minutes: the marts refresh a few times a day.
 */

const TTL_MS = 10 * 60 * 1000;

type Totals = Record<string, number | null>;

async function totals(metrics: string[], dateRange?: string): Promise<Totals | null> {
  try {
    const res = (await otterMetrics.query({ metrics, dateRange })) as { rows?: Totals[] };
    return res.rows?.[0] ?? null;
  } catch (err) {
    console.warn("[meerkats-summary]", metrics[0], err instanceof Error ? err.message : err);
    return null;
  }
}

type Row = Record<string, string | number | null>;

/** Grouped rows (e.g. per campaign); [] when the query fails. */
async function grouped(metrics: string[], groupBy: string[], orderBy: string[], limit: number, dateRange?: string): Promise<Row[]> {
  try {
    const res = (await otterMetrics.query({ metrics, groupBy, orderBy, limit, dateRange })) as { rows?: Row[] };
    return res.rows ?? [];
  } catch (err) {
    console.warn("[meerkats-summary]", metrics[0], err instanceof Error ? err.message : err);
    return [];
  }
}

/** Campaigns below this many sends are too small for a bounce rate to mean much. */
const BOUNCE_MIN_SENT = 5000;

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export type MeerkatsSummary = {
  asOf: string;
  sending: { sent: number; instantly: number; emailbison: number; leadsContacted: number; bounces: number } | null;
  /** Master Inbox's reply log: every sender, classified in one place. */
  replies: { total: number; positive: number; last7: number | null; positiveLast7: number | null } | null;
  opportunities: { count: number; value: number } | null;
  last7: { instantlySent: number } | null;
  prospecting: { apolloContacts: number; apolloAccounts: number; apolloActivities: number } | null;
  mailboxes: { active: number; total: number; instantlyActive: number; emailbisonConnected: number } | null;
  /** Bounces per sender; worst = highest bounce rate among campaigns with real volume. */
  deliverability: {
    platforms: Array<{ platform: "instantly" | "emailbison" | "apollo"; sent: number; bounces: number }>;
    worst: Array<{ platform: "instantly" | "emailbison"; name: string; sent: number; bounces: number }>;
    mailboxes: { instantlyActive: number; instantlyTotal: number; emailbisonConnected: number; emailbisonTotal: number };
  } | null;
  /** Apollo: calls (by rep) and sequence emails. */
  apollo: {
    calls: number;
    callsByOwner: Array<{ owner: string; calls: number }>;
    emails: { delivered: number; replied: number; bounced: number };
  } | null;
};

/**
 * The same numbers for Meerkats' preset ranges, where its marts carry dates:
 * Instantly sending, leads contacted and opportunity count; Master Inbox
 * replies; Apollo contacts, accounts, calls and emails. Bounces, opportunity
 * value, EmailBison sending and mailboxes have no dates in Meerkats.
 */
export const SUMMARY_RANGES = ["all", "7d", "30d", "90d"] as const;
export type SummaryRange = (typeof SUMMARY_RANGES)[number];
const PRESET: Record<Exclude<SummaryRange, "all">, string> = { "7d": "last_7_days", "30d": "last_30_days", "90d": "last_90_days" };

export type MeerkatsWindow = {
  range: Exclude<SummaryRange, "all">;
  instantly: { sent: number; leadsContacted: number; opportunities: number } | null;
  replies: { total: number; positive: number } | null;
  prospecting: { apolloContacts: number; apolloAccounts: number } | null;
  apollo: MeerkatsSummary["apollo"];
};

async function loadWindow(range: Exclude<SummaryRange, "all">): Promise<MeerkatsWindow> {
  const dr = PRESET[range];
  const [inst, mi, contacts, accounts, mail, byOwner] = await Promise.all([
    totals(["instantly_emails_sent", "instantly_new_leads_contacted", "instantly_opportunities"], dr),
    totals(["masterinbox_replies_logged", "masterinbox_positive_replies"], dr),
    totals(["apollo_new_contacts"], dr),
    totals(["apollo_new_accounts"], dr),
    totals(["apollo_emails_delivered", "apollo_emails_replied", "apollo_emails_bounced"], dr),
    grouped(["apollo_activities"], ["owner_name", "activity_kind"], ["-apollo_activities"], 20, dr),
  ]);
  const calls = byOwner.filter((r) => r.activity_kind === "call" && r.owner_name);
  return {
    range,
    instantly: inst
      ? { sent: n(inst.instantly_emails_sent), leadsContacted: n(inst.instantly_new_leads_contacted), opportunities: n(inst.instantly_opportunities) }
      : null,
    replies: mi ? { total: n(mi.masterinbox_replies_logged), positive: n(mi.masterinbox_positive_replies) } : null,
    prospecting: contacts || accounts ? { apolloContacts: n(contacts?.apollo_new_contacts), apolloAccounts: n(accounts?.apollo_new_accounts) } : null,
    apollo: {
      calls: calls.reduce((a, r) => a + n(r.apollo_activities as number), 0),
      callsByOwner: calls.slice(0, 3).map((r) => ({ owner: String(r.owner_name), calls: n(r.apollo_activities as number) })),
      emails: { delivered: n(mail?.apollo_emails_delivered), replied: n(mail?.apollo_emails_replied), bounced: n(mail?.apollo_emails_bounced) },
    },
  };
}

const windowCache = new Map<string, { at: number; value: MeerkatsWindow }>();

let cache: { at: number; value: MeerkatsSummary } | null = null;

async function load(): Promise<MeerkatsSummary> {
  const [
    [instDaily, instCamp, instLeads, eb, mi, mi7, inst7, apolloContacts, apolloAccounts, apolloAct, instBox, ebBox, apolloMail],
    [instByCampaign, ebByCampaign, callsByOwner],
  ] = await Promise.all([
    Promise.all([
      totals(["instantly_emails_sent", "instantly_new_leads_contacted", "instantly_opportunities"]),
      totals(["instantly_bounces"]),
      totals(["instantly_opportunity_value"]),
      totals(["emailbison_emails_sent", "emailbison_campaign_replies", "emailbison_leads_contacted", "emailbison_bounces"]),
      totals(["masterinbox_replies_logged", "masterinbox_positive_replies"]),
      totals(["masterinbox_replies_logged", "masterinbox_positive_replies"], "last_7_days"),
      totals(["instantly_emails_sent"], "last_7_days"),
      totals(["apollo_new_contacts"]),
      totals(["apollo_new_accounts"]),
      totals(["apollo_activities"]),
      totals(["instantly_mailboxes", "instantly_active_mailboxes"]),
      totals(["emailbison_connected_mailboxes", "emailbison_mailboxes"]),
      totals(["apollo_emails_delivered", "apollo_emails_replied", "apollo_emails_bounced"]),
    ]),
    Promise.all([
      grouped(["instantly_campaign_lifetime_sent", "instantly_bounces"], ["campaign_name"], ["-instantly_campaign_lifetime_sent"], 500),
      grouped(["emailbison_emails_sent", "emailbison_bounces"], ["campaign_name"], ["-emailbison_emails_sent"], 500),
      grouped(["apollo_activities"], ["owner_name", "activity_kind"], ["-apollo_activities"], 20),
    ]),
  ]);

  const campaigns = [
    ...instByCampaign.map((r) => ({
      platform: "instantly" as const,
      name: String(r.campaign_name ?? ""),
      sent: n(r.instantly_campaign_lifetime_sent as number),
      bounces: n(r.instantly_bounces as number),
    })),
    ...ebByCampaign.map((r) => ({
      platform: "emailbison" as const,
      name: String(r.campaign_name ?? ""),
      sent: n(r.emailbison_emails_sent as number),
      bounces: n(r.emailbison_bounces as number),
    })),
  ].filter((c) => c.name);
  const sum = (p: string, k: "sent" | "bounces") => campaigns.filter((c) => c.platform === p).reduce((a, c) => a + c[k], 0);
  const calls = callsByOwner.filter((r) => r.activity_kind === "call" && r.owner_name);

  const instSent = n(instDaily?.instantly_emails_sent);
  const ebSent = n(eb?.emailbison_emails_sent);
  return {
    asOf: new Date().toISOString(),
    sending:
      instDaily || eb
        ? {
            sent: instSent + ebSent,
            instantly: instSent,
            emailbison: ebSent,
            leadsContacted: n(instDaily?.instantly_new_leads_contacted) + n(eb?.emailbison_leads_contacted),
            bounces: n(instCamp?.instantly_bounces) + n(eb?.emailbison_bounces),
          }
        : null,
    replies: mi
      ? {
          total: n(mi.masterinbox_replies_logged),
          positive: n(mi.masterinbox_positive_replies),
          last7: mi7 ? n(mi7.masterinbox_replies_logged) : null,
          positiveLast7: mi7 ? n(mi7.masterinbox_positive_replies) : null,
        }
      : null,
    opportunities:
      instDaily || instLeads ? { count: n(instDaily?.instantly_opportunities), value: n(instLeads?.instantly_opportunity_value) } : null,
    last7: inst7 ? { instantlySent: n(inst7.instantly_emails_sent) } : null,
    prospecting:
      apolloContacts || apolloAccounts || apolloAct
        ? {
            apolloContacts: n(apolloContacts?.apollo_new_contacts),
            apolloAccounts: n(apolloAccounts?.apollo_new_accounts),
            apolloActivities: n(apolloAct?.apollo_activities),
          }
        : null,
    deliverability:
      campaigns.length || apolloMail
        ? {
            platforms: [
              { platform: "instantly" as const, sent: sum("instantly", "sent"), bounces: sum("instantly", "bounces") },
              { platform: "emailbison" as const, sent: sum("emailbison", "sent"), bounces: sum("emailbison", "bounces") },
              {
                platform: "apollo" as const,
                sent: n(apolloMail?.apollo_emails_delivered) + n(apolloMail?.apollo_emails_bounced),
                bounces: n(apolloMail?.apollo_emails_bounced),
              },
            ].filter((p) => p.sent > 0),
            worst: campaigns
              .filter((c) => c.sent >= BOUNCE_MIN_SENT)
              .sort((a, b) => b.bounces / b.sent - a.bounces / a.sent)
              .slice(0, 5),
            mailboxes: {
              instantlyActive: n(instBox?.instantly_active_mailboxes),
              instantlyTotal: n(instBox?.instantly_mailboxes),
              emailbisonConnected: n(ebBox?.emailbison_connected_mailboxes),
              emailbisonTotal: n(ebBox?.emailbison_mailboxes),
            },
          }
        : null,
    apollo:
      apolloMail || calls.length
        ? {
            calls: calls.reduce((a, r) => a + n(r.apollo_activities as number), 0),
            callsByOwner: calls.slice(0, 3).map((r) => ({ owner: String(r.owner_name), calls: n(r.apollo_activities as number) })),
            emails: {
              delivered: n(apolloMail?.apollo_emails_delivered),
              replied: n(apolloMail?.apollo_emails_replied),
              bounced: n(apolloMail?.apollo_emails_bounced),
            },
          }
        : null,
    mailboxes:
      instBox || ebBox
        ? {
            active: n(instBox?.instantly_active_mailboxes) + n(ebBox?.emailbison_connected_mailboxes),
            total: n(instBox?.instantly_mailboxes) + n(ebBox?.emailbison_mailboxes ?? ebBox?.emailbison_connected_mailboxes),
            instantlyActive: n(instBox?.instantly_active_mailboxes),
            emailbisonConnected: n(ebBox?.emailbison_connected_mailboxes),
          }
        : null,
  };
}

export const meerkatsSummaryService = {
  /** Dated numbers for a preset range (cached like get()). */
  async window(range: Exclude<SummaryRange, "all">): Promise<MeerkatsWindow> {
    const hit = windowCache.get(range);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const value = await loadWindow(range);
    windowCache.set(range, { at: Date.now(), value });
    return value;
  },

  /** Cached aggregates; null when the Meerkats integration isn't configured or nothing answered. */
  async get(): Promise<MeerkatsSummary | null> {
    if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
    const value = await load();
    const empty = !value.sending && !value.replies && !value.opportunities && !value.prospecting && !value.mailboxes;
    if (empty) return null;
    cache = { at: Date.now(), value };
    return value;
  },
};
