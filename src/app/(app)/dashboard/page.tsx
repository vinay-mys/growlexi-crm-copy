import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { actorId } from "@/server/auth/rbac";
import { dashboardStats, taskService } from "@/server/services/activity.service";
import { dealService } from "@/server/services/deal.service";
import { meetingService } from "@/server/services/meeting.service";
import { options } from "@/server/services/options.service";
import { SUMMARY_RANGES, meerkatsSummaryService } from "@/server/services/meerkats-summary.service";
import { RangeSelect } from "@/components/outbound";
import { outboundService } from "@/server/services/outbound.service";
import { OutboundQuery } from "@/server/api/schemas";
import { ACTION_KINDS } from "@/server/db/schema/enums";
import { platformLabel } from "@/lib/platforms";
import { FieldCard } from "@/components/record/record-parts";
import { TaskPanel } from "@/components/crm/task-panel";
import { Pill } from "@/components/crm/badges";
import { DEAL_STAGES } from "@/lib/stages";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const principal = await getServerPrincipal();
  const me = actorId(principal);
  const requested = (await searchParams).range;
  const range = (SUMMARY_RANGES as readonly string[]).includes(requested) ? (requested as (typeof SUMMARY_RANGES)[number]) : "all";
  const [t, to, ts, tm, ta, format, stats, pipeline, upcoming, recent, myTasks, users, mk, win, ob, actions] = await Promise.all([
    getTranslations("crm.dashboard"),
    getTranslations("outbound"),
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
    range === "all" ? Promise.resolve(null) : meerkatsSummaryService.window(range).catch(() => null),
    outboundService.overview(OutboundQuery.parse({ sort: "positive", range })).catch(() => null),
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
  const top = (ob?.campaigns ?? []).filter((c) => c.positive > 0).slice(0, 5);
  const rangeLabel = to(`range.${range}`);
  // The numbers for the selected range. Meerkats dates Instantly sending, leads
  // and opportunity count, Master Inbox replies and Apollo; EmailBison sends come
  // from the pull's own daily history (complete only after it covers the range).
  const ebSent = ob?.datedSent?.emailbison ?? 0;
  const ebSince = ob?.datedSent?.emailbisonSince ?? null;
  const view = win
    ? {
        sent: (win.instantly?.sent ?? 0) + ebSent,
        instantlySent: win.instantly?.sent ?? 0,
        emailbisonSent: ebSent,
        replies: win.replies?.total ?? 0,
        positive: win.replies?.positive ?? 0,
        leads: win.instantly?.leadsContacted ?? 0,
        oppCount: win.instantly?.opportunities ?? 0,
        contacts: win.prospecting?.apolloContacts ?? 0,
        accounts: win.prospecting?.apolloAccounts ?? 0,
        apollo: win.apollo,
      }
    : {
        sent: mk?.sending?.sent ?? 0,
        instantlySent: mk?.sending?.instantly ?? 0,
        emailbisonSent: mk?.sending?.emailbison ?? 0,
        replies: mk?.replies?.total ?? 0,
        positive: mk?.replies?.positive ?? 0,
        leads: mk?.sending?.leadsContacted ?? 0,
        oppCount: opps?.count ?? 0,
        contacts: mk?.prospecting?.apolloContacts ?? 0,
        accounts: mk?.prospecting?.apolloAccounts ?? 0,
        apollo: mk?.apollo ?? null,
      };
  const since = ebSince ? format.dateTime(new Date(`${ebSince}T00:00:00Z`), { day: "numeric", month: "short" }) : null;
  const sentSplit = since
    ? t("outbound.sentSplitSince", { instantly: n(view.instantlySent), emailbison: n(view.emailbisonSent), since })
    : t("outbound.sentSplit", { instantly: n(view.instantlySent), emailbison: n(view.emailbisonSent) });
  const funnel = mk
    ? [
        // Leads contacted is Instantly-only within a range, so it leaves the funnel there.
        ...(win ? [] : [{ key: "leads", value: view.leads }]),
        { key: "sent", value: view.sent },
        { key: "replies", value: view.replies },
        { key: "positive", value: view.positive },
        { key: "opps", value: view.oppCount },
      ]
    : [];
  // log scale: the steps span five orders of magnitude
  const maxLog = Math.log10(Math.max(10, ...funnel.map((f) => f.value)));
  const bar = (v: number) => (v > 0 ? Math.max(2, (Math.log10(v + 1) / maxLog) * 100) : 0);
  const dl = mk?.deliverability;
  const ap = view.apollo;
  const openTotal = ACTION_KINDS.reduce((a, k) => a + (actions[k] ?? 0), 0);
  const bounceTone = (bounces: number, sent: number) => (sent && bounces / sent >= 0.02 ? "text-warning" : "text-ink");
  const card = "rounded-xl border border-line bg-surface p-5 shadow-card";
  const dt = (d: Date | null) => (d ? format.dateTime(d, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-serif text-h3 font-normal text-ink">{t("greeting", { name })}</h1>
          <p className="text-body-sm text-ink-muted">{t("subtitle")}</p>
        </div>
        <RangeSelect ranges={SUMMARY_RANGES} />
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-h4 text-ink">{t("outbound.title")}</h2>
          {mk && (
            <span className="text-caption text-ink-muted">
              {t("outbound.source", { range: rangeLabel, when: format.relativeTime(new Date(mk.asOf)) })}
            </span>
          )}
        </div>
        {!mk ? (
          <p className="text-body-sm text-ink-muted">{t("outbound.unavailable")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <FieldCard label={t("outbound.sent")} caption={sentSplit}>
              <span className="font-serif text-h4">{n(view.sent)}</span>
            </FieldCard>
            <FieldCard
              label={t("outbound.replies")}
              caption={
                win
                  ? since
                    ? t("outbound.replyRatePending")
                    : t("outbound.replyRateOnly", { rate: pct(view.replies, view.sent) })
                  : t("outbound.replyRate", { rate: pct(view.replies, view.sent), n: n(mk.replies?.last7 ?? 0) })
              }
            >
              <span className="font-serif text-h4">{n(view.replies)}</span>
            </FieldCard>
            <FieldCard
              label={t("outbound.positive")}
              caption={
                win
                  ? t("outbound.positiveShare", { share: pct(view.positive, view.replies) })
                  : t("outbound.positiveCaption", { share: pct(view.positive, view.replies), n: n(mk.replies?.positiveLast7 ?? 0) })
              }
            >
              <span className="font-serif text-h4">{n(view.positive)}</span>
            </FieldCard>
            {win ? (
              <FieldCard label={t("outbound.opps")} caption={t("outbound.oppsWindow", { value: money(opps?.value ?? 0) })}>
                <span className="font-serif text-h4">{n(view.oppCount)}</span>
              </FieldCard>
            ) : (
              <FieldCard label={t("outbound.oppValue")} caption={t("outbound.oppsCaption", { count: opps?.count ?? 0 })}>
                <span className="font-serif text-h4">{money(opps?.value ?? 0)}</span>
              </FieldCard>
            )}
            <FieldCard
              label={t("outbound.leads")}
              caption={win ? t("outbound.leadsWindow") : t("outbound.bounces", { n: n(mk.sending?.bounces ?? 0) })}
            >
              <span className="font-serif text-h4">{n(view.leads)}</span>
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
            <p className="mb-4 text-caption text-ink-muted">{win ? t("funnel.helpWindow", { range: rangeLabel.toLowerCase() }) : t("funnel.help")}</p>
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
            <p className="mb-4 text-caption text-ink-muted">{t("top.help", { range: rangeLabel.toLowerCase() })}</p>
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
              <Link href={`/outbound?sort=positive${win ? `&range=${range}` : ""}`} className="text-link hover:underline">
                {t("top.byPositive")}
              </Link>
              <Link href={`/outbound?sort=rate${win ? `&range=${range}` : ""}`} className="text-link hover:underline">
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

      {mk && (mk.prospecting || win?.prospecting || ap) && (
        <section className="space-y-3">
          <div>
            <h2 className="font-serif text-h4 text-ink">{t("prospecting.title")}</h2>
            <p className="text-caption text-ink-muted">{t("prospecting.help", { range: rangeLabel.toLowerCase() })}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <FieldCard label={t("prospecting.contacts")} caption={t("prospecting.accounts", { n: n(view.accounts) })}>
              <span className="font-serif text-h4">{n(view.contacts)}</span>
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
