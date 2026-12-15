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
};

let cache: { at: number; value: MeerkatsSummary } | null = null;

async function load(): Promise<MeerkatsSummary> {
  const [instDaily, instCamp, instLeads, eb, mi, mi7, inst7, apolloContacts, apolloAccounts, apolloAct, instBox, ebBox] =
    await Promise.all([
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
      totals(["emailbison_connected_mailboxes"]),
    ]);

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
    mailboxes:
      instBox || ebBox
        ? {
            active: n(instBox?.instantly_active_mailboxes) + n(ebBox?.emailbison_connected_mailboxes),
            total: n(instBox?.instantly_mailboxes) + n(ebBox?.emailbison_connected_mailboxes),
            instantlyActive: n(instBox?.instantly_active_mailboxes),
            emailbisonConnected: n(ebBox?.emailbison_connected_mailboxes),
          }
        : null,
  };
}

export const meerkatsSummaryService = {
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
