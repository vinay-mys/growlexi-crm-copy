import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { getServerPrincipal } from "@/server/auth/session";
import { outboundService } from "@/server/services/outbound.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldCard } from "@/components/record/record-parts";
import { Pill } from "@/components/crm/badges";
import { ActionStatusButtons, InvestigationPanel } from "@/components/outbound";
import { platformLabel } from "@/lib/platforms";

export const dynamic = "force-dynamic";

type DupCampaign = { campaignId: string; campaign: string; platform: string; client: string | null; firstContactedAt: string | null };
type Daily = { day: string; delivered: number; replies: number; positive_replies: number };
type Reply = { campaign: string; platform: string; received_at: Date; sentiment: string | null; snippet: string | null; responded_at: Date | null };

/** AI Investigation view for one Action Centre item. */
export default async function ActionInvestigationPage({ params }: { params: Promise<{ id: string }> }) {
  await getServerPrincipal();
  const { id } = await params;
  const [t, format, { item, evidence }] = await Promise.all([getTranslations("actions"), getFormatter(), outboundService.getAction(id)]);
  const details = item.details as Record<string, unknown>;
  const dt = (v: string | Date) => format.dateTime(new Date(v), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const pct = (num: number, den: number) => (den ? format.number(num / den, { style: "percent", maximumFractionDigits: 1 }) : "—");
  const receivedAt = typeof details.receivedAt === "string" ? details.receivedAt : null;

  return (
    <div className="space-y-6">
      <Link href="/action-centre" className="inline-flex items-center gap-1 text-body-sm text-ink-muted hover:text-ink">
        <ChevronLeft className="size-4" /> {t("backToList")}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Pill value={item.priority} label={t(`priority.${item.priority}`)} />
            <span className="text-caption text-ink-muted">{t(`kind.${item.kind}`)}</span>
            {item.status !== "open" && <Pill value="cancelled" label={t(`status.${item.status}`)} />}
          </div>
          <h1 className="max-w-3xl font-serif text-h3 font-normal text-ink">{item.issue}</h1>
          {item.status !== "open" && item.resolved_at && (
            <p className="text-caption text-ink-muted">
              {t("closedBy", { status: t(`status.${item.status}`), when: format.relativeTime(new Date(item.resolved_at)), by: item.resolved_by_name ?? "none" })}
            </p>
          )}
        </div>
        <ActionStatusButtons id={item.id} status={item.status} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <FieldCard label={t("meta.client")}>
          {item.client_id ? (
            <Link className="hover:underline" href={`/organizations/${item.client_id}`}>
              {item.client_name}
            </Link>
          ) : (
            <span className="text-ink-muted">{t("unassignedClient")}</span>
          )}
        </FieldCard>
        <FieldCard label={item.prospect_email ? t("meta.prospect") : item.kind === "inbox_label" ? t("meta.label") : t("meta.campaign")}>
          {item.kind === "inbox_label" && typeof details.label === "string" ? (
            details.label
          ) : item.prospect_email ? (
            <span className="block truncate" title={item.prospect_email}>
              {item.prospect_name ? `${item.prospect_name} · ` : ""}
              {item.prospect_email}
            </span>
          ) : (
            (item.campaign_name ?? "—")
          )}
        </FieldCard>
        <FieldCard label={t("meta.source")}>{item.source ? item.source.split(", ").map(platformLabel).join(", ") : "—"}</FieldCard>
        <FieldCard label={receivedAt && item.status === "open" ? t("meta.waiting") : t("meta.detected")}>
          {receivedAt && item.status === "open" ? format.relativeTime(new Date(receivedAt)) : dt(item.detected_at)}
        </FieldCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle>{t("ai.title")}</CardTitle>
              <CardDescription>{t("ai.desc")}</CardDescription>
            </CardHeader>
            <CardContent>
              <InvestigationPanel id={item.id} initial={item.investigation} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t("recommended")}</CardTitle>
            </CardHeader>
            <CardContent className="text-body-sm text-ink-body">{item.recommended_action}</CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("evidence")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {item.kind === "positive_reply_awaiting" && (
                <>
                  {typeof details.snippet === "string" && details.snippet && (
                    <div>
                      <p className="mb-1 text-caption text-ink-muted">{t("replySnippet")}</p>
                      <blockquote className="border-l-2 border-line pl-3 text-body-sm whitespace-pre-wrap text-ink-body">{details.snippet}</blockquote>
                    </div>
                  )}
                  {Array.isArray(evidence.history) && evidence.history.length > 1 && (
                    <div>
                      <p className="mb-1 text-caption text-ink-muted">{t("replyHistory")}</p>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t("col2.received")}</TableHead>
                            <TableHead>{t("col2.campaign")}</TableHead>
                            <TableHead>{t("col2.sentiment")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(evidence.history as Reply[]).map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="whitespace-nowrap">{dt(r.received_at)}</TableCell>
                              <TableCell className="max-w-40 truncate">{r.campaign}</TableCell>
                              <TableCell className="text-ink-muted">{r.sentiment ?? "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </>
              )}

              {item.kind === "duplicate_outreach" && Array.isArray(details.campaigns) && (
                <div>
                  <p className="mb-1 text-caption text-ink-muted">{t("dupCampaigns")}</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("col2.campaign")}</TableHead>
                        <TableHead>{t("col2.client")}</TableHead>
                        <TableHead>{t("firstContacted")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(details.campaigns as DupCampaign[]).map((c) => (
                        <TableRow key={c.campaignId}>
                          <TableCell className="max-w-44">
                            <div className="truncate">{c.campaign}</div>
                            <div className="text-caption text-ink-muted">{platformLabel(c.platform)}</div>
                          </TableCell>
                          <TableCell>{c.client ?? <span className="text-ink-muted">{t("unassignedClient")}</span>}</TableCell>
                          <TableCell className="whitespace-nowrap text-ink-muted">{c.firstContactedAt ? dt(c.firstContactedAt) : "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {item.kind === "inbox_label" && (
                <div>
                  <p className="mb-1 text-caption text-ink-muted">{t("labelCounts", { label: String(details.label ?? ""), inbox: platformLabel(String(details.inbox ?? "")) })}</p>
                  <Table>
                    <TableBody>
                      {(["last7", "last30", "total"] as const).map((k) => (
                        <TableRow key={k}>
                          <TableCell>{t(`labelWindow.${k}`)}</TableCell>
                          <TableCell className="text-right tabular-nums">{format.number(Number(details[k] ?? 0))}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <p className="mt-2 text-caption text-ink-muted">{t("labelNote")}</p>
                </div>
              )}

              {item.kind === "performance_decline" && Array.isArray(evidence.daily) && (
                <div>
                  <p className="mb-1 text-caption text-ink-muted">{t("dailyTitle")}</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("col2.day")}</TableHead>
                        <TableHead className="text-right">{t("col2.delivered")}</TableHead>
                        <TableHead className="text-right">{t("col2.replies")}</TableHead>
                        <TableHead className="text-right">{t("col2.rate")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(evidence.daily as Daily[]).map((r) => (
                        <TableRow key={r.day}>
                          <TableCell className="whitespace-nowrap">{format.dateTime(new Date(`${r.day}T00:00:00`), { day: "numeric", month: "short" })}</TableCell>
                          <TableCell className="text-right tabular-nums">{format.number(r.delivered)}</TableCell>
                          <TableCell className="text-right tabular-nums">{format.number(r.replies)}</TableCell>
                          <TableCell className="text-right tabular-nums text-ink-muted">{pct(r.replies, r.delivered)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
