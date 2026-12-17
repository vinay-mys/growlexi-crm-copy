import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ReplyReviewListQuery } from "@/server/api/schemas";
import { replyReviewService } from "@/server/services/reply-review.service";
import { NEGATIVE_CATEGORIES } from "@/server/db/schema";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/crm/badges";
import { ReplyFilters, ReviewNowButton } from "@/components/replies";

export const dynamic = "force-dynamic";

const RANGES = [7, 30, 90] as const;

/** Home: negative replies, each tied to the email copy that drew it. */
export default async function RepliesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const raw = await searchParams;
  const q = ReplyReviewListQuery.parse(raw);
  const [t, format, list, summary, options] = await Promise.all([
    getTranslations("replies"),
    getFormatter(),
    replyReviewService.list(q),
    replyReviewService.summary(q.days),
    replyReviewService.filterOptions(),
  ]);
  const href = (patch: Record<string, string | number | undefined>) => {
    const merged = { ...raw, ...patch, page: patch.page ?? undefined };
    const p = new URLSearchParams(Object.entries(merged).filter(([, v]) => v !== undefined && v !== "") as [string, string][]);
    return `?${p.toString()}`;
  };
  const catCount = new Map(summary.byCategory.map((c) => [c.key, c.n]));
  const removals = catCount.get("remove_me") ?? 0;
  const pending = summary.replies - summary.reviewed;
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
  const maxCause = Math.max(1, ...summary.byCause.map((c) => c.n));
  const icpCount = new Map(summary.byIcp.map((c) => [c.key, c.n]));
  const icpTotal = summary.byIcp.reduce((a, c) => a + c.n, 0);
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
          <p className="max-w-2xl text-body-sm text-ink-muted">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          {RANGES.map((d) => (
            <Button key={d} asChild size="sm" variant={q.days === d ? "default" : "outline"}>
              <Link href={href({ days: d })}>{t("lastDays", { days: d })}</Link>
            </Button>
          ))}
        </div>
      </div>

      {/* headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t("stat.replies")} value={format.number(summary.replies)} />
        <Stat
          label={t("stat.negative")}
          value={format.number(summary.negative)}
          note={t("stat.ofReviewed", { pct: pct(summary.negative, summary.reviewed) })}
          strong
        />
        <Stat label={t("stat.removals")} value={format.number(removals)} note={t("stat.removalsNote")} />
        <Stat label={t("stat.withCopy")} value={format.number(summary.negativeWithCopy)} note={t("stat.withCopyNote")} />
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface-warm p-4">
          <div>
            <p className="text-caption text-ink-muted">{t("stat.pending")}</p>
            <p className="text-h3 tabular-nums text-ink">{format.number(pending)}</p>
          </div>
          <ReviewNowButton pending={pending} />
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          {/* view + category */}
          <div className="flex flex-wrap items-center gap-2">
            {(["negative", "all", "unreviewed"] as const).map((v) => (
              <Button key={v} asChild size="sm" variant={q.view === v && !q.category ? "default" : "outline"}>
                <Link href={href({ view: v, category: undefined })}>{t(`view.${v}`)}</Link>
              </Button>
            ))}
            <span className="mx-1 h-5 w-px bg-line" />
            {NEGATIVE_CATEGORIES.map((c) => (
              <Button key={c} asChild size="sm" variant={q.category === c ? "default" : "outline"}>
                <Link href={href({ category: c, view: "all" })}>
                  {t(`categoryName.${c}`)} <span className="tabular-nums opacity-70">{catCount.get(c) ?? 0}</span>
                </Link>
              </Button>
            ))}
          </div>

          <ReplyFilters campaigns={options.campaigns} channels={options.channels} />

          {(q.cause || q.campaign || q.icp || q.area) && (
            <p className="text-body-sm text-ink-muted">
              {q.icp && t("filteredIcp", { fit: t(`icpName.${q.icp}`) })}{" "}
              {q.area && t("filteredArea", { area: t(`areaName.${q.area}`) })}{" "}
              {q.cause && t("filteredCause", { cause: t(`causeName.${q.cause}`) })}{" "}
              {q.campaign && t("filteredCampaign", { campaign: q.campaign })}{" "}
              <Link className="text-link underline underline-offset-2" href={href({ cause: undefined, campaign: undefined, icp: undefined, area: undefined })}>
                {t("clearFilters")}
              </Link>
            </p>
          )}

          <Card className="divide-y divide-line p-0">
            {list.items.length === 0 && (
              <div className="space-y-2 p-10 text-center">
                <p className="text-ink">{summary.replies === 0 ? t("empty.noData") : t("empty.noMatch")}</p>
                {summary.replies === 0 && <p className="mx-auto max-w-lg text-body-sm text-ink-muted">{t("empty.noDataHelp")}</p>}
              </div>
            )}
            {list.items.map((r) => (
              <Link
                key={r.id}
                href={`/replies/${r.id}`}
                className="grid gap-3 p-4 transition-colors hover:bg-surface-warm focus-visible:bg-surface-warm focus-visible:outline-none md:grid-cols-[220px_1fr]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {r.category ? (
                      <Pill value={r.category} label={t(`categoryName.${r.category}`)} />
                    ) : (
                      <Pill value="other" label={r.reviewError ? t("reviewError") : t("notReviewed")} />
                    )}
                    {r.icpFit && <Pill value={`fit_${r.icpFit}`} label={t(`icpName.${r.icpFit}`)} />}
                    {r.categorySource === "human" && <span className="text-caption text-ink-muted">{t("byPerson")}</span>}
                  </div>
                  <p className="truncate text-label text-ink">{r.contactName || r.contactEmail}</p>
                  <p className="truncate text-caption text-ink-muted">
                    {[r.jobTitle, r.companyName].filter(Boolean).join(" · ") || r.contactEmail}
                  </p>
                  <p className="text-caption text-ink-muted" title={format.dateTime(r.receivedAt, { dateStyle: "medium", timeStyle: "short" })}>
                    {format.dateTime(r.receivedAt, { dateStyle: "medium" })}
                  </p>
                </div>
                <div className="min-w-0 space-y-2">
                  <p className="line-clamp-2 text-body-sm text-ink">“{r.replyBody.replace(/\s+/g, " ").slice(0, 320)}”</p>
                  {r.review?.summary && <p className="line-clamp-2 text-body-sm text-ink-body">{r.review.summary}</p>}
                  {r.statedReason && (
                    <p className="line-clamp-1 text-caption text-ink-muted">
                      {t("rca.stated")}: <span className="text-ink">{r.statedReason}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-caption text-ink-muted">
                    {r.likelyCause && (
                      <span className="rounded-full bg-lime-tint px-2 py-0.5 text-lime-ink" title={t("rca.inferred")}>
                        {t(`causeName.${r.likelyCause}`)}
                      </span>
                    )}
                    {r.recommendationArea && r.recommendationArea !== "none" && (
                      <span className="rounded-full border border-line px-2 py-0.5">{t("fixArea", { area: t(`areaName.${r.recommendationArea}`) })}</span>
                    )}
                    {r.campaignName && <span className="truncate">{r.campaignName}</span>}
                    {r.sentStep != null && <span>{t("stepVariant", { step: r.sentStep, variant: r.sentVariant ?? "–" })}</span>}
                    {!r.sentBody && <span className="text-warning">{t("noSentCopy")}</span>}
                  </div>
                </div>
              </Link>
            ))}
          </Card>

          {pages > 1 && (
            <div className="flex items-center justify-between text-body-sm text-ink-muted">
              <span>{t("pageOf", { page: q.page, pages, total: list.total })}</span>
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline" disabled={q.page <= 1}>
                  <Link href={href({ page: Math.max(1, q.page - 1) })} aria-disabled={q.page <= 1} className={cn(q.page <= 1 && "pointer-events-none opacity-50")}>
                    {t("prev")}
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href={href({ page: Math.min(pages, q.page + 1) })} aria-disabled={q.page >= pages} className={cn(q.page >= pages && "pointer-events-none opacity-50")}>
                    {t("next")}
                  </Link>
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* why: likely causes */}
        <aside className="space-y-4">
          <Card className="space-y-4 p-5">
            <div>
              <h2 className="text-label text-ink">{t("icp.title")}</h2>
              <p className="text-caption text-ink-muted">{t("icp.subtitle")}</p>
            </div>
            {icpTotal === 0 ? (
              <p className="text-body-sm text-ink-muted">{t("causes.empty")}</p>
            ) : (
              <ul className="space-y-2">
                {(["poor", "good", "uncertain"] as const).map((f) => (
                  <li key={f}>
                    <Link href={href({ icp: f, view: "negative" })} className="group flex items-center justify-between gap-2 text-body-sm">
                      <span className={cn("group-hover:underline", q.icp === f && "font-semibold")}>
                        <Pill value={`fit_${f}`} label={t(`icpName.${f}`)} />
                      </span>
                      <span className="tabular-nums text-ink-muted">
                        {icpCount.get(f) ?? 0} · {pct(icpCount.get(f) ?? 0, icpTotal)}%
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {summary.byArea.length > 0 && (
              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-caption font-medium text-ink-muted">{t("icp.whatToChange")}</p>
                <ul className="space-y-1">
                  {summary.byArea.map((a) => (
                    <li key={a.key}>
                      <Link href={href({ area: a.key ?? undefined, view: "negative" })} className="flex justify-between text-body-sm hover:underline">
                        <span className={cn(q.area === a.key && "font-semibold")}>{t(`areaName.${a.key}`)}</span>
                        <span className="tabular-nums text-ink-muted">{a.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
          <Card className="space-y-4 p-5">
            <div>
              <h2 className="text-label text-ink">{t("causes.title")}</h2>
              <p className="text-caption text-ink-muted">{t("causes.subtitle", { days: q.days })}</p>
            </div>
            {summary.byCause.length === 0 && <p className="text-body-sm text-ink-muted">{t("causes.empty")}</p>}
            <ul className="space-y-3">
              {summary.byCause.map((c) => (
                <li key={c.key}>
                  <Link href={href({ cause: c.key ?? undefined, view: "negative" })} className="group block space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-body-sm">
                      <span className={cn("text-ink group-hover:underline", q.cause === c.key && "font-semibold")}>{t(`causeName.${c.key}`)}</span>
                      <span className="tabular-nums text-ink-muted">{c.n}</span>
                    </div>
                    <div className="h-2 rounded-full bg-surface-sunken">
                      <div className="h-2 rounded-full bg-action" style={{ width: `${(c.n / maxCause) * 100}%` }} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <Button asChild size="sm" variant="outline" className="w-full">
              <Link href={`/replies/patterns?days=${q.days}`}>{t("causes.seePatterns")}</Link>
            </Button>
          </Card>
          <p className="px-1 text-caption text-ink-muted">{t("aboutCategories")}</p>
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className={cn("space-y-1 rounded-2xl border border-line p-4", strong ? "bg-charcoal text-on-charcoal" : "bg-surface")}>
      <p className={cn("text-caption", strong ? "text-on-charcoal/70" : "text-ink-muted")}>{label}</p>
      <p className={cn("text-h3 tabular-nums", strong ? "text-lime" : "text-ink")}>{value}</p>
      {note && <p className={cn("text-caption", strong ? "text-on-charcoal/70" : "text-ink-muted")}>{note}</p>}
    </div>
  );
}
