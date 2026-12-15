import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { actorId } from "@/server/auth/rbac";
import { dashboardStats, taskService } from "@/server/services/activity.service";
import { dealService } from "@/server/services/deal.service";
import { meetingService } from "@/server/services/meeting.service";
import { options } from "@/server/services/options.service";
import { meerkatsSummaryService } from "@/server/services/meerkats-summary.service";
import { outboundService } from "@/server/services/outbound.service";
import { OutboundQuery } from "@/server/api/schemas";
import { ACTION_KINDS } from "@/server/db/schema/enums";
import { platformLabel } from "@/lib/platforms";
import { FieldCard } from "@/components/record/record-parts";
import { TaskPanel } from "@/components/crm/task-panel";
import { Pill } from "@/components/crm/badges";
import { DEAL_STAGES } from "@/lib/stages";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const principal = await getServerPrincipal();
  const me = actorId(principal);
  const [t, ts, tm, ta, format, stats, pipeline, upcoming, recent, myTasks, users, mk, top, actions] = await Promise.all([
    getTranslations("crm.dashboard"),
    getTranslations("crm.stages.deal"),
    getTranslations("crm.meeting"),
    getTranslations("actions.kind"),
    getFormatter(),
    dashboardStats(me),
    dealService.pipelineSummary(),
    meetingService.list({ when: "upcoming", page: 1, pageSize: 6 }),
    meetingService.list({ when: "past", page: 1, pageSize: 6 }),
    taskService.list(principal, { filter: "open", mine: true, page: 1, pageSize: 8 }),
    options.users(),
    meerkatsSummaryService.get().catch(() => null),
    outboundService
      .overview(OutboundQuery.parse({ sort: "positive" }))
      .then((o) => o.campaigns.filter((c) => c.positive > 0).slice(0, 5))
      .catch(() => []),
    outboundService.openActionsByKind().catch(() => ({}) as Partial<Record<string, number>>),
  ]);
  const money = (n: number) => format.number(n, { maximumFractionDigits: 0 });
  const weighted = pipeline.filter((p) => p.stage !== "won" && p.stage !== "lost").reduce((s, p) => s + p.weighted, 0);
  const maxAmount = Math.max(1, ...pipeline.map((p) => p.amount));
  const name = principal.kind === "user" ? principal.user.name.split(" ")[0] : "";
  const n = (v: number) => format.number(v);
  const pct = (num: number, den: number) =>
    den ? format.number(num / den, { style: "percent", maximumFractionDigits: num / den < 0.01 ? 2 : 1 }) : "—";
  const opps = mk?.opportunities;
  const hasDeals = pipeline.some((p) => p.count > 0);
  const funnel = mk
    ? [
        { key: "leads", value: mk.sending?.leadsContacted ?? 0 },
        { key: "sent", value: mk.sending?.sent ?? 0 },
        { key: "replies", value: mk.replies?.total ?? 0 },
        { key: "positive", value: mk.replies?.positive ?? 0 },
        { key: "opps", value: opps?.count ?? 0 },
      ]
    : [];
  // log scale: the steps span five orders of magnitude
  const maxLog = Math.log10(Math.max(10, ...funnel.map((f) => f.value)));
  const bar = (v: number) => (v > 0 ? Math.max(2, (Math.log10(v + 1) / maxLog) * 100) : 0);
  const dl = mk?.deliverability;
  const ap = mk?.apollo;
  const openTotal = ACTION_KINDS.reduce((a, k) => a + (actions[k] ?? 0), 0);
  const bounceTone = (bounces: number, sent: number) => (sent && bounces / sent >= 0.02 ? "text-warning" : "text-ink");
  const card = "rounded-xl border border-line bg-surface p-5 shadow-card";
  const dt = (d: Date | null) => (d ? format.dateTime(d, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-serif text-h3 font-normal text-ink">{t("greeting", { name })}</h1>
        <p className="text-body-sm text-ink-muted">{t("subtitle")}</p>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-h4 text-ink">{t("outbound.title")}</h2>
          {mk && (
            <span className="text-caption text-ink-muted">
              {t("outbound.source", { when: format.relativeTime(new Date(mk.asOf)) })}
            </span>
          )}
        </div>
        {!mk ? (
          <p className="text-body-sm text-ink-muted">{t("outbound.unavailable")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <FieldCard
              label={t("outbound.sent")}
              caption={
                mk.last7
                  ? t("outbound.sent7", { n: n(mk.last7.instantlySent) })
                  : t("outbound.sentSplit", { instantly: n(mk.sending?.instantly ?? 0), emailbison: n(mk.sending?.emailbison ?? 0) })
              }
            >
              <span className="font-serif text-h4" title={t("outbound.sentSplit", { instantly: n(mk.sending?.instantly ?? 0), emailbison: n(mk.sending?.emailbison ?? 0) })}>
                {n(mk.sending?.sent ?? 0)}
              </span>
            </FieldCard>
            <FieldCard
              label={t("outbound.replies")}
              caption={t("outbound.replyRate", { rate: pct(mk.replies?.total ?? 0, mk.sending?.sent ?? 0), n: n(mk.replies?.last7 ?? 0) })}
            >
              <span className="font-serif text-h4">{n(mk.replies?.total ?? 0)}</span>
            </FieldCard>
            <FieldCard
              label={t("outbound.positive")}
              caption={t("outbound.positiveCaption", { share: pct(mk.replies?.positive ?? 0, mk.replies?.total ?? 0), n: n(mk.replies?.positiveLast7 ?? 0) })}
            >
              <span className="font-serif text-h4">{n(mk.replies?.positive ?? 0)}</span>
            </FieldCard>
            <FieldCard label={t("outbound.opps")} caption={t("outbound.oppsCaption", { count: opps?.count ?? 0 })}>
              <span className="font-serif text-h4">{money(opps?.value ?? 0)}</span>
            </FieldCard>
            <FieldCard label={t("outbound.leads")} caption={t("outbound.bounces", { n: n(mk.sending?.bounces ?? 0) })}>
              <span className="font-serif text-h4">{n(mk.sending?.leadsContacted ?? 0)}</span>
            </FieldCard>
            <FieldCard
              label={t("outbound.mailboxes")}
              caption={t("outbound.mailboxesCaption", {
                instantly: n(mk.mailboxes?.instantlyActive ?? 0),
                total: n(dl?.mailboxes.instantlyTotal ?? 0),
                emailbison: n(mk.mailboxes?.emailbisonConnected ?? 0),
              })}
            >
              <span className="font-serif text-h4">{n(mk.mailboxes?.active ?? 0)}</span>
            </FieldCard>
          </div>
        )}
      </section>

      {mk && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className={card}>
            <h2 className="font-serif text-h4 text-ink">{t("funnel.title")}</h2>
            <p className="mb-4 text-caption text-ink-muted">{t("funnel.help")}</p>
            <ul className="space-y-3">
              {funnel.map((f, i) => (
                <li key={f.key} className="grid grid-cols-[130px_minmax(0,1fr)_110px] items-center gap-3 text-body-sm">
                  <span className="text-ink">{t(`funnel.${f.key}`)}</span>
                  <div className="h-2 rounded-full bg-surface-sunken">
                    <div className="h-2 rounded-full bg-action" style={{ width: `${bar(f.value)}%` }} />
                  </div>
                  <span className="text-right tabular-nums">
                    <span className="text-ink">{n(f.value)}</span>
                    {i > 1 && (
                      <span className="block text-caption text-ink-muted">{t("funnel.ofPrev", { rate: pct(f.value, funnel[i - 1].value) })}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className={card}>
            <h2 className="font-serif text-h4 text-ink">{t("attention.title")}</h2>
            <p className="mb-4 text-caption text-ink-muted">{t("attention.help")}</p>
            {openTotal === 0 ? (
              <p className="text-body-sm text-ink-muted">{t("attention.none")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {ACTION_KINDS.map((k) => (
                  <li key={k}>
                    <Link href={`/action-centre?kind=${k}`} className="flex items-center justify-between gap-3 py-2.5 text-body-sm hover:underline">
                      <span className="text-ink">{ta(k)}</span>
                      <span className={`font-serif text-lead tabular-nums ${actions[k] && k === "positive_reply_awaiting" ? "text-danger" : "text-ink"}`}>
                        {n(actions[k] ?? 0)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/action-centre" className="mt-4 inline-block text-caption text-link hover:underline">
              {t("attention.open")}
            </Link>
          </section>

          <section className={card}>
            <h2 className="font-serif text-h4 text-ink">{t("top.title")}</h2>
            <p className="mb-4 text-caption text-ink-muted">{t("top.help")}</p>
            {top.length === 0 ? (
              <p className="text-body-sm text-ink-muted">{t("top.empty")}</p>
            ) : (
              <table className="w-full text-body-sm">
                <thead>
                  <tr className="text-caption text-ink-muted">
                    <th className="pb-2 text-left font-normal">{t("top.campaign")}</th>
                    <th className="w-px whitespace-nowrap pb-2 text-right font-normal">{t("top.positive")}</th>
                    <th className="w-px whitespace-nowrap pb-2 pl-3 text-right font-normal">{t("top.rate")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {top.map((c) => (
                    <tr key={c.id}>
                      <td className="max-w-0 py-2 pr-3">
                        <span className="block truncate text-ink" title={c.name}>
                          {c.name}
                        </span>
                        <span className="text-caption text-ink-muted">{platformLabel(c.platform)}</span>
                      </td>
                      <td className="py-2 text-right tabular-nums text-ink">{n(c.positive)}</td>
                      <td className="py-2 pl-3 text-right tabular-nums text-ink-muted">{pct(c.replies, c.delivered)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-caption">
              <Link href="/outbound?sort=positive" className="text-link hover:underline">
                {t("top.byPositive")}
              </Link>
              <Link href="/outbound?sort=rate" className="text-link hover:underline">
                {t("top.byRate")}
              </Link>
            </div>
          </section>

          <section className={card}>
            <h2 className="font-serif text-h4 text-ink">{t("deliverability.title")}</h2>
            <p className="mb-4 text-caption text-ink-muted">{t("deliverability.help")}</p>
            {!dl || dl.platforms.length === 0 ? (
              <p className="text-body-sm text-ink-muted">{t("deliverability.none")}</p>
            ) : (
              <>
                <ul className="space-y-2">
                  {dl.platforms.map((p) => (
                    <li key={p.platform} className="flex items-baseline justify-between gap-3 text-body-sm">
                      <span className="text-ink">{platformLabel(p.platform)}</span>
                      <span className="text-right tabular-nums">
                        <span className={bounceTone(p.bounces, p.sent)}>{pct(p.bounces, p.sent)}</span>
                        <span className="ml-2 text-caption text-ink-muted">
                          {t("deliverability.ofSent", { bounces: n(p.bounces), sent: n(p.sent) })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-caption text-ink-muted">
                  {t("deliverability.mailboxes", {
                    active: n(dl.mailboxes.instantlyActive),
                    total: n(dl.mailboxes.instantlyTotal),
                    connected: n(dl.mailboxes.emailbisonConnected),
                    emailbison: n(dl.mailboxes.emailbisonTotal),
                  })}
                </p>
                {dl.worst.length > 0 && (
                  <div className="mt-4">
                    <h3 className="text-label text-ink">{t("deliverability.worst")}</h3>
                    <p className="mb-2 text-caption text-ink-muted">{t("deliverability.worstHelp", { min: n(5000) })}</p>
                    <ul className="divide-y divide-line">
                      {dl.worst.map((c) => (
                        <li key={`${c.platform}:${c.name}`} className="flex items-baseline justify-between gap-3 py-2 text-body-sm">
                          <span className="min-w-0">
                            <span className="block truncate text-ink" title={c.name}>
                              {c.name}
                            </span>
                            <span className="text-caption text-ink-muted">
                              {platformLabel(c.platform)} · {t("deliverability.ofSent", { bounces: n(c.bounces), sent: n(c.sent) })}
                            </span>
                          </span>
                          <span className={`shrink-0 tabular-nums ${bounceTone(c.bounces, c.sent)}`}>{pct(c.bounces, c.sent)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {mk && (mk.prospecting || ap) && (
        <section className="space-y-3">
          <div>
            <h2 className="font-serif text-h4 text-ink">{t("prospecting.title")}</h2>
            <p className="text-caption text-ink-muted">{t("prospecting.help")}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <FieldCard label={t("prospecting.contacts")} caption={t("prospecting.accounts", { n: n(mk.prospecting?.apolloAccounts ?? 0) })}>
              <span className="font-serif text-h4">{n(mk.prospecting?.apolloContacts ?? 0)}</span>
            </FieldCard>
            <FieldCard
              label={t("prospecting.calls")}
              caption={ap?.callsByOwner.map((o) => t("prospecting.callsBy", { owner: o.owner, n: n(o.calls) })).join(" · ") || undefined}
            >
              <span className="font-serif text-h4">{n(ap?.calls ?? 0)}</span>
            </FieldCard>
            <FieldCard
              label={t("prospecting.emailReplies")}
              caption={t("prospecting.emailCaption", { rate: pct(ap?.emails.replied ?? 0, ap?.emails.delivered ?? 0), delivered: n(ap?.emails.delivered ?? 0) })}
            >
              <span className="font-serif text-h4">{n(ap?.emails.replied ?? 0)}</span>
            </FieldCard>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-serif text-h4 text-ink">{t("crmTitle")}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <FieldCard label={t("pipeline")} caption={t("openDeals", { count: stats.openDeals })}>
            <span className="font-serif text-h4">{money(stats.pipeline)}</span>
          </FieldCard>
          <FieldCard label={t("weighted")}>
            <span className="font-serif text-h4">{money(weighted)}</span>
          </FieldCard>
          <FieldCard label={t("myTasks")} caption={stats.overdueTasks ? t("overdue", { count: stats.overdueTasks }) : undefined}>
            <Link href="/tasks" className="font-serif text-h4 hover:underline">
              {stats.myOpenTasks}
            </Link>
          </FieldCard>
          <FieldCard label={t("unmatched")} caption={t("unmatchedHelp")}>
            <Link href="/meetings?when=all&unmatched=true" className="font-serif text-h4 hover:underline">
              {stats.meetingsWithUnmatched}
            </Link>
          </FieldCard>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {hasDeals && (
          <section className={card}>
            <h2 className="mb-4 font-serif text-h4 text-ink">{t("pipelineByStage")}</h2>
            <ul className="space-y-3">
              {DEAL_STAGES.map((s) => {
                const row = pipeline.find((p) => p.stage === s);
                return (
                  <li key={s} className="grid grid-cols-[110px_minmax(0,1fr)_90px] items-center gap-3 text-body-sm">
                    <Link href="/deals" className="text-ink hover:underline">
                      {ts(s)} <span className="text-ink-muted tabular-nums">{row?.count ?? 0}</span>
                    </Link>
                    <div className="h-2 rounded-full bg-surface-sunken">
                      <div className="h-2 rounded-full bg-action" style={{ width: `${((row?.amount ?? 0) / maxAmount) * 100}%` }} />
                    </div>
                    <span className="text-right text-ink-muted tabular-nums">{money(row?.amount ?? 0)}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="rounded-xl border border-line bg-surface p-5 shadow-card">
          <h2 className="mb-4 font-serif text-h4 text-ink">{t("upcoming")}</h2>
          <ul className="space-y-3">
            {upcoming.rows.map(({ meeting: m, orgName }) => (
              <li key={m.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/meetings/${m.id}`} className="text-label text-ink hover:underline">
                    {m.title}
                  </Link>
                  <p className="truncate text-caption text-ink-muted">{[dt(m.scheduledStart), orgName].filter(Boolean).join(" · ")}</p>
                </div>
                {m.joinUrl && (
                  <a href={m.joinUrl} target="_blank" rel="noreferrer" className="shrink-0 text-caption text-link hover:underline">
                    {tm("join")}
                  </a>
                )}
              </li>
            ))}
            {upcoming.rows.length === 0 && <li className="text-body-sm text-ink-muted">{t("noUpcoming")}</li>}
          </ul>
        </section>

        <section className="rounded-xl border border-line bg-surface p-5 shadow-card">
          <h2 className="mb-4 font-serif text-h4 text-ink">{t("recent")}</h2>
          <ul className="space-y-3">
            {recent.rows.map(({ meeting: m, orgName, unmatchedCount }) => (
              <li key={m.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/meetings/${m.id}`} className="text-label text-ink hover:underline">
                    {m.title}
                  </Link>
                  <p className="truncate text-caption text-ink-muted">{[dt(m.recordingStart ?? m.scheduledStart), orgName].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="flex shrink-0 items-center gap-1.5">
                  {unmatchedCount > 0 && <span className="rounded-full bg-warning-tint px-2 py-0.5 text-caption text-warning">{tm("unmatchedN", { count: unmatchedCount })}</span>}
                  <Pill value={m.source} label={tm(`sources.${m.source}`)} />
                </span>
              </li>
            ))}
            {recent.rows.length === 0 && <li className="text-body-sm text-ink-muted">{t("noRecent")}</li>}
          </ul>
        </section>

        <TaskPanel tasks={myTasks.rows} users={users} title={t("myTasks")} />
      </div>
    </div>
  );
}
