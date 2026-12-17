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
  const notes: Array<[string, string | null | undefined]> = [
    [t("detail.hook"), rev?.hook],
    [t("detail.body"), rev?.body],
    [t("detail.cta"), rev?.cta],
    [t("detail.icpFit"), rev?.icpFit],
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
          {r.likelyCause && (
            <span className="rounded-full bg-lime-tint px-2.5 py-0.5 text-caption font-medium text-lime-ink">
              {t("detail.likelyCause")}: {t(`causeName.${r.likelyCause}`)}
            </span>
          )}
        </div>
        {rev?.summary && <p className="text-body text-ink">{rev.summary}</p>}
        {r.reviewError && <p className="text-body-sm text-danger">{t("detail.reviewError", { error: r.reviewError })}</p>}
        {r.isNegative && (
          <dl className="grid gap-4 sm:grid-cols-2">
            {notes.map(([label, text]) => (
              <div key={label} className="space-y-1 rounded-xl bg-surface-warm p-3">
                <dt className="text-caption font-medium text-ink-muted">{label}</dt>
                <dd className="text-body-sm text-ink">{text || t("detail.noNote")}</dd>
              </div>
            ))}
          </dl>
        )}
        {rev && (
          <p className="text-caption text-ink-muted">
            {t("detail.reviewedBy", { model: rev.model, confidence: Math.round(rev.confidence * 100) })}
          </p>
        )}
      </Card>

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
