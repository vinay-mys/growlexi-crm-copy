import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { AppError } from "@/server/api/errors";
import { replyReviewService } from "@/server/services/reply-review.service";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/crm/badges";
import { CategorySelect, ReReviewButton } from "@/components/replies";

export const dynamic = "force-dynamic";

/** One reply beside the email that drew it, with the copy review. */
export default async function ReplyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [t, format] = await Promise.all([getTranslations("replies"), getFormatter()]);
  const r = await replyReviewService.get(id).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const rev = r.review;
  const rca = r.isNegative && rev && rev.icp.evidence ? rev : null;
  const prospect: Array<[string, string | number | null]> = [
    [t("rca.title"), r.jobTitle],
    [t("rca.company"), r.companyName],
    [t("rca.industry"), r.companyIndustry ? (r.sicCode ? `${r.companyIndustry} · SIC ${r.sicCode}` : r.companyIndustry) : null],
    [t("rca.employees"), r.companyEmployees],
    [t("rca.location"), r.location || r.country],
    [t("rca.segment"), r.campaignName],
  ];

  return (
    <div className="space-y-6">
      <Link href="/replies" className="inline-flex items-center gap-1 text-body-sm text-link underline-offset-2 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {t("detail.back")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-serif text-h3 font-normal text-ink">{r.contactName || r.contactEmail}</h1>
          <p className="text-body-sm text-ink-muted">
            {[r.jobTitle, r.companyName].filter(Boolean).join(" · ")}
            {(r.jobTitle || r.companyName) && " · "}
            <a className="text-link underline-offset-2 hover:underline" href={`mailto:${r.contactEmail}`}>
              {r.contactEmail}
            </a>
          </p>
          <p className="text-caption text-ink-muted">
            {t("detail.received", { when: format.dateTime(r.receivedAt, { dateStyle: "medium", timeStyle: "short" }) })}
            {r.channel && ` · ${t.has(`channelName.${r.channel}`) ? t(`channelName.${r.channel}`) : r.channel}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CategorySelect id={r.id} value={r.category} />
          <ReReviewButton id={r.id} />
        </div>
      </div>

      {/* the verdict */}
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          {r.category ? <Pill value={r.category} label={t(`categoryName.${r.category}`)} /> : <Pill value="other" label={t("notReviewed")} />}
          {r.categorySource === "human" && <span className="text-caption text-ink-muted">{t("byPerson")}</span>}
          {rca && <Pill value={`fit_${rca.icp.fit}`} label={t(`icpName.${rca.icp.fit}`)} />}
        </div>
        {rev?.summary && <p className="text-body text-ink">{rev.summary}</p>}
        {r.reviewError && <p className="text-body-sm text-danger">{t("detail.reviewError", { error: r.reviewError })}</p>}
        {rev && (
          <p className="text-caption text-ink-muted">
            {t("detail.reviewedBy", { model: rev.model, confidence: Math.round(rev.confidence * 100) })}
          </p>
        )}
      </Card>

      {rca && (
        <Card className="space-y-6 p-5">
          <h2 className="text-label text-ink">{t("rca.heading")}</h2>

          {/* 1. who we contacted */}
          <section className="space-y-3">
            <h3 className="text-caption font-medium uppercase tracking-wide text-ink-muted">{t("rca.step1")}</h3>
            <dl className="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-3">
              {prospect.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-caption text-ink-muted">{label}</dt>
                  <dd className="truncate text-ink" title={value == null ? undefined : String(value)}>
                    {value ?? <span className="text-ink-muted">{t("rca.unknown")}</span>}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="space-y-1 rounded-xl bg-surface-warm p-3">
              <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink">
                <Pill value={`fit_${rca.icp.fit}`} label={t(`icpName.${rca.icp.fit}`)} />
                {rca.icp.rule && <span className="font-medium">{rca.icp.rule}</span>}
              </p>
              <p className="text-body-sm text-ink-body">{rca.icp.evidence}</p>
            </div>
          </section>

          {/* 2. what they said vs what we think */}
          <section className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1 rounded-xl border border-line p-3">
              <h3 className="text-caption font-medium text-ink-muted">{t("rca.stated")}</h3>
              <p className="text-body-sm text-ink">{rca.statedReason ?? t("rca.noStated")}</p>
              {rca.statedQuote && <p className="text-caption italic text-ink-muted">“{rca.statedQuote}”</p>}
            </div>
            <div className="space-y-1 rounded-xl border border-dashed border-line p-3">
              <h3 className="text-caption font-medium text-ink-muted">{t("rca.inferred")}</h3>
              <p className="text-body-sm font-medium text-ink">{t(`causeName.${rca.inferredCause}`)}</p>
              <p className="text-body-sm text-ink-body">{rca.inferredWhy}</p>
            </div>
          </section>

          {rca.evidence.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-caption font-medium text-ink-muted">{t("rca.evidence")}</h3>
              <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink-body">
                {rca.evidence.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </section>
          )}

          {/* 3. copy, only when the right person was contacted */}
          <section className="space-y-3">
            <h3 className="text-caption font-medium uppercase tracking-wide text-ink-muted">{t("rca.step2")}</h3>
            {rca.copy ? (
              <div className="grid gap-3 md:grid-cols-3">
                {(["hook", "body", "cta"] as const).map((k) => {
                  const p = rca.copy![k];
                  return (
                    <div key={k} className={`space-y-1 rounded-xl p-3 ${p.score === 1 ? "bg-danger-tint" : "bg-surface-warm"}`}>
                      <p className="flex items-baseline justify-between gap-2">
                        <span className="text-caption font-medium text-ink-muted">{t(`detail.${k}`)}</span>
                        <span className="text-caption font-semibold text-ink">{t(`rca.score${p.score}`)}</span>
                      </p>
                      <p className="text-body-sm text-ink">{p.finding}</p>
                      {p.suggestion && (
                        <p className="text-body-sm text-ink-body">
                          <span className="font-medium">{t("rca.tryInstead")}</span> {p.suggestion}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-body-sm text-ink-muted">{rca.icp.fit === "poor" ? t("rca.copySkippedPoor") : t("rca.copySkippedNoEmail")}</p>
            )}
          </section>

          {/* 4. what to change */}
          <section className="space-y-1 rounded-xl bg-charcoal p-4 text-on-charcoal">
            <h3 className="text-caption font-medium text-on-charcoal/70">
              {t("rca.recommendation")} · <span className="text-lime">{t(`areaName.${rca.recommendation.area}`)}</span>
            </h3>
            <p className="text-body-sm">{rca.recommendation.text}</p>
          </section>
        </Card>
      )}

      {/* side by side */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-5">
          <div>
            <h2 className="text-label text-ink">{t("detail.theirReply")}</h2>
            {r.replySubject && <p className="text-caption text-ink-muted">{r.replySubject}</p>}
          </div>
          <p className="text-body-sm whitespace-pre-wrap text-ink">{r.replyBody}</p>
        </Card>
        <Card className="space-y-3 p-5">
          <div>
            <h2 className="text-label text-ink">{t("detail.whatWeSent")}</h2>
            <p className="text-caption text-ink-muted">
              {[r.campaignName, r.sentStep != null ? t("stepVariant", { step: r.sentStep, variant: r.sentVariant ?? "–" }) : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          {r.sentBody || r.sentSubject ? (
            <>
              <p className="text-label text-ink">{r.sentSubject || t("detail.threadFollowUp")}</p>
              <p className="text-body-sm whitespace-pre-wrap text-ink-body">{r.sentBody}</p>
              {r.channel === "instantly" && <p className="text-caption text-ink-muted">{t("detail.spintaxNote")}</p>}
            </>
          ) : (
            <p className="text-body-sm text-ink-muted">{t("detail.noSentCopy")}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
