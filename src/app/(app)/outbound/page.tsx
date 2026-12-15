import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { getServerPrincipal } from "@/server/auth/session";
import { OUTBOUND_SORTS, OutboundQuery } from "@/server/api/schemas";
import { outboundService } from "@/server/services/outbound.service";
import { organizationService } from "@/server/services/organization.service";
import { meerkatsPullService } from "@/server/services/meerkats-pull.service";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldCard } from "@/components/record/record-parts";
import { CampaignClientSelect, MeerkatsPullButton, OutboundFilters } from "@/components/outbound";
import { platformLabel } from "@/lib/platforms";

export const dynamic = "force-dynamic";

/** A. Outbound Overview — the agency owner's consolidated view across clients and platforms. */
export default async function OutboundPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const principal = await getServerPrincipal();
  const q = OutboundQuery.parse(await searchParams);
  const canAssign = principal.kind === "user" && (principal.user.role === "manager" || principal.user.role === "admin");
  const [t, format, data, filters, orgs, [lastPull]] = await Promise.all([
    getTranslations("outbound"),
    getFormatter(),
    outboundService.overview(q),
    outboundService.filterOptions(),
    canAssign ? organizationService.options().then((os) => os.map((o) => ({ id: o.id, label: o.name }))) : Promise.resolve([]),
    meerkatsPullService.recentRuns(1),
  ]);
  const n = (v: number) => format.number(v);
  const pct = (num: number, den: number) => (den ? format.number(num / den, { style: "percent", maximumFractionDigits: num / den < 0.01 ? 2 : 1 }) : "—");
  const d = (s: string) => format.dateTime(new Date(`${s}T00:00:00`), { day: "numeric", month: "short", year: "numeric" });
  // Sortable column headers keep the current filters.
  const sortHeader = (key: (typeof OUTBOUND_SORTS)[number], label: string) => {
    const params = Object.fromEntries(
      Object.entries({ range: q.range, from: q.from, to: q.to, client: q.client, platform: q.platform, sort: key === "delivered" ? undefined : key }).filter(
        ([, v]) => v,
      ),
    ) as Record<string, string>;
    const active = q.sort === key;
    return (
      <TableHead className="text-right" aria-sort={active ? "descending" : undefined}>
        <Link
          href={`/outbound?${new URLSearchParams(params)}`}
          className={`inline-flex items-center gap-1 hover:underline ${active ? "text-ink" : ""}`}
          title={key === "rate" ? t("sortRateHelp") : undefined}
        >
          {label}
          {active && <span aria-hidden>↓</span>}
        </Link>
      </TableHead>
    );
  };
  const actionHref = `/action-centre?${new URLSearchParams(Object.fromEntries(Object.entries({ client: q.client, platform: q.platform }).filter(([, v]) => v)) as Record<string, string>)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
          <p className="text-body-sm text-ink-muted">
            {q.range === "all" ? t("subtitleAll") : t("subtitle", { from: d(data.range.from), to: d(data.range.to) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canAssign && (
            <MeerkatsPullButton
              lastAt={(lastPull?.finishedAt ?? lastPull?.startedAt)?.toISOString() ?? null}
              lastError={lastPull?.status === "failed" ? lastPull.error : null}
            />
          )}
          <Button asChild variant={data.openActions ? "default" : "outline"}>
            <Link href={actionHref}>
              {t("actionLink", { count: data.openActions })} <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>
      </div>

      <OutboundFilters clients={filters.clients} platforms={filters.platforms} withRange />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {data.datedSent ? (
          <FieldCard
            label={t("kpi.sent")}
            caption={[
              data.datedSent.instantly !== null && t("kpi.sentInstantlyPart", { n: n(data.datedSent.instantly) }),
              data.datedSent.emailbison !== null &&
                (data.datedSent.emailbisonSince
                  ? t("kpi.sentEmailbisonSince", {
                      n: n(data.datedSent.emailbison),
                      since: format.dateTime(new Date(`${data.datedSent.emailbisonSince}T00:00:00Z`), { day: "numeric", month: "short" }),
                    })
                  : t("kpi.sentEmailbisonPart", { n: n(data.datedSent.emailbison) })),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <span className="font-serif text-h4">{n(data.datedSent.sent)}</span>
          </FieldCard>
        ) : (
          <FieldCard label={t("kpi.delivered")}>
            <span className="font-serif text-h4">{n(data.totals.delivered)}</span>
          </FieldCard>
        )}
        <FieldCard
          label={t("kpi.replies")}
          caption={
            data.datedSent
              ? data.datedSent.rate
                ? t(data.datedSent.rate.instantlyOnly ? "kpi.replyRateInstantly" : "kpi.replyRateSent", {
                    rate: pct(data.datedSent.rate.replies, data.datedSent.rate.sent),
                  })
                : t("kpi.replyRatePending")
              : t("kpi.replyRate", { rate: pct(data.totals.replies, data.totals.delivered) })
          }
        >
          <span className="font-serif text-h4">{n(data.totals.replies)}</span>
        </FieldCard>
        <FieldCard label={t("kpi.positive")} caption={t("kpi.positiveRate", { rate: pct(data.totals.positive, data.totals.replies) })}>
          <span className="font-serif text-h4">{n(data.totals.positive)}</span>
        </FieldCard>
        <FieldCard label={t("kpi.awaiting")} caption={t("kpi.awaitingHelp")} className={data.totals.awaiting ? "border-danger" : undefined}>
          <Link
            href={`/action-centre?${new URLSearchParams({ kind: "positive_reply_awaiting", ...(q.client ? { client: q.client } : {}), ...(q.platform ? { platform: q.platform } : {}) })}`}
            className={`font-serif text-h4 hover:underline ${data.totals.awaiting ? "text-danger" : ""}`}
          >
            {n(data.totals.awaiting)}
          </Link>
        </FieldCard>
      </div>

      {data.campaigns.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("emptyTitle")}</CardTitle>
            <CardDescription>{t("emptyDesc")}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("col.client")}</TableHead>
                <TableHead>{t("col.campaign")}</TableHead>
                <TableHead>{t("col.platform")}</TableHead>
                {sortHeader("delivered", t("col.delivered"))}
                {sortHeader("replies", t("col.replies"))}
                {sortHeader("positive", t("col.positive"))}
                {sortHeader("rate", t("col.replyRate"))}
                <TableHead className="text-right">{t("col.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.campaigns.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    {canAssign ? (
                      <CampaignClientSelect campaignId={c.id} clientId={c.client_id} orgs={orgs} />
                    ) : c.client_id ? (
                      <Link className="hover:underline" href={`/organizations/${c.client_id}`}>
                        {c.client_name}
                      </Link>
                    ) : (
                      <span className="text-ink-muted">{t("unassigned")}</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-72 truncate" title={c.name}>
                    {c.name}
                  </TableCell>
                  <TableCell className="text-ink-muted">{platformLabel(c.platform)}</TableCell>
                  <TableCell className="text-right tabular-nums">{data.datedSent && !c.delivered ? "—" : n(c.delivered)}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(c.replies)}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(c.positive)}</TableCell>
                  <TableCell className="text-right tabular-nums text-ink-muted">{pct(c.replies, c.delivered)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.open_actions ? (
                      <Link className="text-danger hover:underline" href={`/action-centre?campaign=${c.id}`}>
                        {c.open_actions}
                      </Link>
                    ) : (
                      <span className="text-ink-muted">0</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
