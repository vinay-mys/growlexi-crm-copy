import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { actorId } from "@/server/auth/rbac";
import { dashboardStats, taskService } from "@/server/services/activity.service";
import { dealService } from "@/server/services/deal.service";
import { meetingService } from "@/server/services/meeting.service";
import { options } from "@/server/services/options.service";
import { meerkatsSummaryService } from "@/server/services/meerkats-summary.service";
import { FieldCard } from "@/components/record/record-parts";
import { TaskPanel } from "@/components/crm/task-panel";
import { Pill } from "@/components/crm/badges";
import { DEAL_STAGES } from "@/lib/stages";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const principal = await getServerPrincipal();
  const me = actorId(principal);
  const [t, ts, tm, format, stats, pipeline, upcoming, recent, myTasks, users, mk] = await Promise.all([
    getTranslations("crm.dashboard"),
    getTranslations("crm.stages.deal"),
    getTranslations("crm.meeting"),
    getFormatter(),
    dashboardStats(me),
    dealService.pipelineSummary(),
    meetingService.list({ when: "upcoming", page: 1, pageSize: 6 }),
    meetingService.list({ when: "past", page: 1, pageSize: 6 }),
    taskService.list(principal, { filter: "open", mine: true, page: 1, pageSize: 8 }),
    options.users(),
    meerkatsSummaryService.get().catch(() => null),
  ]);
  const money = (n: number) => format.number(n, { maximumFractionDigits: 0 });
  const weighted = pipeline.filter((p) => p.stage !== "won" && p.stage !== "lost").reduce((s, p) => s + p.weighted, 0);
  const maxAmount = Math.max(1, ...pipeline.map((p) => p.amount));
  const name = principal.kind === "user" ? principal.user.name.split(" ")[0] : "";
  const n = (v: number) => format.number(v);
  const pct = (num: number, den: number) => (den ? format.number(num / den, { style: "percent", maximumFractionDigits: 2 }) : "—");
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
  const dt = (d: Date | null) => (d ? format.dateTime(d, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-h3 font-normal text-ink">{t("greeting", { name })}</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <FieldCard
          label={t("pipeline")}
          caption={opps?.count ? t("withOpps", { deals: stats.openDeals, opps: opps.count }) : t("openDeals", { count: stats.openDeals })}
        >
          <span className="font-serif text-h4">{money(stats.pipeline + (opps?.value ?? 0))}</span>
        </FieldCard>
        <FieldCard label={t("weighted")} caption={opps?.count ? t("oppsNotWeighted") : undefined}>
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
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
            <FieldCard label={t("outbound.apollo")} caption={t("outbound.apolloCaption", { accounts: n(mk.prospecting?.apolloAccounts ?? 0) })}>
              <span className="font-serif text-h4">{n(mk.prospecting?.apolloContacts ?? 0)}</span>
            </FieldCard>
            <FieldCard label={t("outbound.activities")} caption={t("outbound.activitiesCaption")}>
              <span className="font-serif text-h4">{n(mk.prospecting?.apolloActivities ?? 0)}</span>
            </FieldCard>
            <FieldCard
              label={t("outbound.mailboxes")}
              caption={t("outbound.mailboxesCaption", {
                instantly: n(mk.mailboxes?.instantlyActive ?? 0),
                total: n((mk.mailboxes?.total ?? 0) - (mk.mailboxes?.emailbisonConnected ?? 0)),
                emailbison: n(mk.mailboxes?.emailbisonConnected ?? 0),
              })}
            >
              <span className="font-serif text-h4">{n(mk.mailboxes?.active ?? 0)}</span>
            </FieldCard>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {!hasDeals && mk ? (
          <section className="rounded-xl border border-line bg-surface p-5 shadow-card">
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
        ) : (
        <section className="rounded-xl border border-line bg-surface p-5 shadow-card">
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
