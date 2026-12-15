import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { ActionListQuery } from "@/server/api/schemas";
import { outboundService } from "@/server/services/outbound.service";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pill } from "@/components/crm/badges";
import { OutboundFilters, RescanButton } from "@/components/outbound";
import { platformLabel } from "@/lib/platforms";

export const dynamic = "force-dynamic";

const KINDS = ["positive_reply_awaiting", "duplicate_outreach", "performance_decline", "inbox_label"] as const;

/** B. Action Centre — exceptions that need an agency team member's attention. */
export default async function ActionCentrePage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const principal = await getServerPrincipal();
  const raw = await searchParams;
  const q = ActionListQuery.parse(raw);
  const canRescan = principal.kind === "user" && (principal.user.role === "manager" || principal.user.role === "admin");
  const [t, format, { items, counts }, filters] = await Promise.all([
    getTranslations("actions"),
    getFormatter(),
    outboundService.listActions(q),
    outboundService.filterOptions(),
  ]);
  const totalOpen = KINDS.reduce((s, k) => s + (counts[k] ?? 0), 0);
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ ...raw, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `?${p.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
        <p className="text-body-sm text-ink-muted">{t("subtitle")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant={!q.kind ? "default" : "outline"}>
          <Link href={href({ kind: undefined })}>
            {t("allKinds")} {q.status === "open" && <span className="tabular-nums opacity-70">{totalOpen}</span>}
          </Link>
        </Button>
        {KINDS.map((k) => (
          <Button key={k} asChild size="sm" variant={q.kind === k ? "default" : "outline"}>
            <Link href={href({ kind: k })}>
              {t(`kindShort.${k}`)} {q.status === "open" && <span className="tabular-nums opacity-70">{counts[k] ?? 0}</span>}
            </Link>
          </Button>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        {(["open", "resolved", "dismissed"] as const).map((s) => (
          <Button key={s} asChild size="sm" variant={q.status === s ? "default" : "outline"}>
            <Link href={href({ status: s })}>{t(`status.${s}`)}</Link>
          </Button>
        ))}
      </div>

      <OutboundFilters clients={filters.clients} platforms={filters.platforms} extra={canRescan ? <RescanButton /> : null} />

      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("col.priority")}</TableHead>
              <TableHead>{t("col.issue")}</TableHead>
              <TableHead>{t("col.client")}</TableHead>
              <TableHead>{t("col.subject")}</TableHead>
              <TableHead>{t("col.sourceDetected")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-ink-muted">
                  {t("empty")}
                </TableCell>
              </TableRow>
            )}
            {items.map((a) => (
              <TableRow key={a.id} className={cn(a.priority === "high" && a.status === "open" && "bg-danger-tint/40")}>
                <TableCell>
                  <Pill value={a.priority} label={t(`priority.${a.priority}`)} />
                </TableCell>
                <TableCell className="xl:whitespace-normal">
                  <div className="w-72 whitespace-normal">
                    <div className="text-caption text-ink-muted">{t(`kind.${a.kind}`)}</div>
                    <div>{a.issue}</div>
                    <div className="mt-1 line-clamp-2 text-caption text-ink-muted" title={a.recommended_action}>
                      {a.recommended_action}
                    </div>
                  </div>
                </TableCell>
                <TableCell>{a.client_name ?? <span className="text-ink-muted">{t("unassignedClient")}</span>}</TableCell>
                <TableCell className="max-w-56 xl:whitespace-normal">
                  {a.prospect_email && <div className="truncate">{a.prospect_name || a.prospect_email}</div>}
                  {a.campaign_name && <div className="truncate text-caption text-ink-muted">{a.campaign_name}</div>}
                </TableCell>
                <TableCell className="text-ink-muted xl:whitespace-normal">
                  <div className="w-28 whitespace-normal">{a.source ? a.source.split(", ").map(platformLabel).join(", ") : "—"}</div>
                  <div className="mt-1 text-caption" title={format.dateTime(new Date(a.detected_at), { dateStyle: "medium", timeStyle: "short" })}>
                    {t("detectedWhen", { when: format.relativeTime(new Date(a.detected_at)) })}
                  </div>
                </TableCell>
                <TableCell>
                  <Button asChild size="sm" variant={a.priority === "high" ? "default" : "outline"}>
                    <Link href={`/action-centre/${a.id}`}>{t("investigate")}</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
