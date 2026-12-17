import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { replyReviewService } from "@/server/services/reply-review.service";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const dynamic = "force-dynamic";

const RANGES = [7, 30, 90] as const;
const Query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

/** Which campaign · step · variant draws the negative replies, and the usual reason. */
export default async function PatternsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { days } = Query.parse(await searchParams);
  const [t, format, rows, summary] = await Promise.all([
    getTranslations("replies"),
    getFormatter(),
    replyReviewService.patterns(days),
    replyReviewService.summary(days),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-serif text-h3 font-normal text-ink">{t("patterns.title")}</h1>
          <p className="max-w-2xl text-body-sm text-ink-muted">{t("patterns.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          {RANGES.map((d) => (
            <Button key={d} asChild size="sm" variant={days === d ? "default" : "outline"}>
              <Link href={`?days=${d}`}>{t("lastDays", { days: d })}</Link>
            </Button>
          ))}
        </div>
      </div>

      {summary.byCause.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {summary.byCause.map((c) => (
            <Link
              key={c.key}
              href={`/replies?view=negative&days=${days}&cause=${c.key}`}
              className="rounded-full border border-line bg-surface px-3 py-1 text-body-sm text-ink hover:bg-surface-warm"
            >
              {t(`causeName.${c.key}`)} <span className="tabular-nums text-ink-muted">{c.n}</span>
            </Link>
          ))}
        </div>
      )}

      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("patterns.col.campaign")}</TableHead>
              <TableHead>{t("patterns.col.stepVariant")}</TableHead>
              <TableHead className="text-right">{t("patterns.col.replies")}</TableHead>
              <TableHead className="text-right">{t("patterns.col.negative")}</TableHead>
              <TableHead className="text-right">{t("patterns.col.removals")}</TableHead>
              <TableHead className="text-right">{t("patterns.col.poorFit")}</TableHead>
              <TableHead>{t("patterns.col.topCause")}</TableHead>
              <TableHead>{t("patterns.col.subject")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-ink-muted">
                  {t("patterns.empty")}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r, i) => (
              <TableRow key={`${r.campaign_name}-${r.sent_step}-${r.sent_variant}-${i}`}>
                <TableCell className="min-w-56 max-w-80 whitespace-normal">
                  <Link
                    className="text-link underline-offset-2 hover:underline"
                    href={`/replies?view=negative&days=${days}&campaign=${encodeURIComponent(r.campaign_name ?? "")}`}
                  >
                    {r.campaign_name ?? t("patterns.noCampaign")}
                  </Link>
                  {r.channel && <div className="text-caption text-ink-muted">{t.has(`channelName.${r.channel}`) ? t(`channelName.${r.channel}`) : r.channel}</div>}
                </TableCell>
                <TableCell className="tabular-nums">{t("stepVariant", { step: r.sent_step ?? "–", variant: r.sent_variant ?? "–" })}</TableCell>
                <TableCell className="text-right tabular-nums">{format.number(r.replies)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {format.number(r.negative)}{" "}
                  <span className="text-caption text-ink-muted">({Math.round((r.negative / Math.max(1, r.replies)) * 100)}%)</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{format.number(r.remove_me)}</TableCell>
                <TableCell className="text-right tabular-nums">{format.number(r.poor_fit)}</TableCell>
                <TableCell>{r.top_cause ? t(`causeName.${r.top_cause}`) : "—"}</TableCell>
                <TableCell className="max-w-80 truncate text-ink-muted" title={r.sample_subject ?? ""}>
                  {r.sample_subject ?? t("detail.threadFollowUp")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <p className="text-caption text-ink-muted">{t("patterns.note")}</p>
    </div>
  );
}
