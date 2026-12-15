"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Markdown } from "@/components/crm/markdown";
import { useApi } from "@/components/crm/forms";
import { platformLabel } from "@/lib/platforms";

const ALL = "__all";

/** Preset range picker (dashboard): writes ?range=, all time clears it. */
export function RangeSelect({ ranges }: { ranges: readonly string[] }) {
  const t = useTranslations("outbound");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const range = params.get("range") ?? "all";
  return (
    <Select
      value={range}
      onValueChange={(v) => {
        const next = new URLSearchParams(params.toString());
        if (v === "all") next.delete("range");
        else next.set("range", v);
        const q = next.toString();
        router.push(q ? `${pathname}?${q}` : pathname);
      }}
    >
      <SelectTrigger className="w-40" aria-label={t("rangeLabel")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ranges.map((r) => (
          <SelectItem key={r} value={r}>
            {t(`range.${r}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Query-string filter bar shared by the Overview and the Action Centre. */
export function OutboundFilters({
  clients,
  platforms,
  withRange = false,
  extra,
}: {
  clients: { id: string; name: string }[];
  platforms: string[];
  withRange?: boolean;
  extra?: React.ReactNode;
}) {
  const t = useTranslations("outbound");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const range = params.get("range") ?? "all";
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");

  function set(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === ALL || v === "") next.delete(k);
      else next.set(k, v);
    }
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {withRange && (
        <Select value={range} onValueChange={(v) => set({ range: v, ...(v === "custom" ? {} : { from: null, to: null }) })}>
          <SelectTrigger className="w-40" aria-label={t("range.30d")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["all", "7d", "30d", "90d", "custom"] as const).map((r) => (
              <SelectItem key={r} value={r}>
                {t(`range.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {withRange && range === "custom" && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to) set({ from, to });
          }}
        >
          <Input type="date" aria-label={t("from")} value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <span className="text-ink-muted">–</span>
          <Input type="date" aria-label={t("to")} value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          <Button type="submit" size="sm" variant="outline" disabled={!from || !to}>
            {t("apply")}
          </Button>
        </form>
      )}
      <Select value={params.get("client") ?? ALL} onValueChange={(v) => set({ client: v })}>
        <SelectTrigger className="w-48" aria-label={t("col.client")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("allClients")}</SelectItem>
          <SelectItem value="unassigned">{t("unassigned")}</SelectItem>
          {clients.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.get("platform") ?? ALL} onValueChange={(v) => set({ platform: v })}>
        <SelectTrigger className="w-44" aria-label={t("col.platform")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("allPlatforms")}</SelectItem>
          {platforms.map((p) => (
            <SelectItem key={p} value={p}>
              {platformLabel(p)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {extra}
    </div>
  );
}

/** Managers/admins assign a campaign to a client organization. */
export function CampaignClientSelect({ campaignId, clientId, orgs }: { campaignId: string; clientId: string | null; orgs: { id: string; label: string }[] }) {
  const t = useTranslations("outbound");
  const { call, busy } = useApi();
  return (
    <Select
      value={clientId ?? ALL}
      disabled={busy}
      onValueChange={async (v) => {
        if (await call(`/api/v1/outbound/campaigns/${campaignId}`, "PATCH", { clientId: v === ALL ? null : v })) toast.success(t("clientSaved"));
      }}
    >
      <SelectTrigger size="sm" className="h-8 w-44" aria-label={t("col.client")}>
        <SelectValue placeholder={t("noClient")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t("noClient")}</SelectItem>
        {orgs.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RescanButton() {
  const t = useTranslations("actions");
  const { call, busy } = useApi();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        const out = await call<Record<string, number>>("/api/v1/outbound/actions/detect", "POST");
        if (out) toast.success(t("rescanned", { count: Object.values(out).reduce((a, b) => a + b, 0) }));
      }}
    >
      <RefreshCw className="size-4" /> {t("rescan")}
    </Button>
  );
}

export function ActionStatusButtons({ id, status }: { id: string; status: "open" | "resolved" | "dismissed" }) {
  const t = useTranslations("actions");
  const { call, busy } = useApi();
  const set = (s: typeof status) => void call(`/api/v1/outbound/actions/${id}`, "PATCH", { status: s });
  if (status !== "open")
    return (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => set("open")}>
        {t("reopen")}
      </Button>
    );
  return (
    <div className="flex gap-2">
      <Button size="sm" disabled={busy} onClick={() => set("resolved")}>
        {t("resolve")}
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => set("dismissed")}>
        {t("dismiss")}
      </Button>
    </div>
  );
}

type Investigation = { answer: string; model?: string | null; at: string; by?: string | null };

export function InvestigationPanel({ id, initial }: { id: string; initial: Investigation | null }) {
  const t = useTranslations("actions.ai");
  const format = useFormatter();
  const { call, busy } = useApi();
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<Investigation | null>(initial);

  async function run() {
    const out = await call<Investigation>(`/api/v1/outbound/actions/${id}/investigate`, "POST", { question: question || undefined });
    if (out) setResult(out);
  }

  return (
    <div className="space-y-3">
      <Textarea placeholder={t("question")} value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} />
      <Button onClick={run} disabled={busy}>
        <Sparkles className="size-4" /> {busy ? t("running") : result ? t("rerun") : t("run")}
      </Button>
      {result && (
        <div className="space-y-2 rounded-lg border border-line bg-surface-sunken p-4">
          <p className="text-caption text-ink-muted">{t("ranBy", { when: format.relativeTime(new Date(result.at)), by: result.by ?? "none" })}</p>
          <Markdown>{result.answer}</Markdown>
        </div>
      )}
    </div>
  );
}

type PullResult = {
  skipped?: string;
  status?: string;
  error?: string | null;
  stats?: { organizations?: { created?: number }; campaigns?: { campaigns?: number } };
};

/** "Sync from Meerkats": pulls organizations + campaign totals now (managers and admins). */
export function MeerkatsPullButton({ lastAt, lastError }: { lastAt: string | null; lastError: string | null }) {
  const t = useTranslations("outbound.pull");
  const format = useFormatter();
  const { call, busy } = useApi();
  return (
    <div className="flex items-center gap-3">
      <span className={`text-body-sm ${lastError ? "text-danger" : "text-ink-muted"}`}>
        {lastError
          ? t("failed", { error: lastError })
          : lastAt
            ? t("last", { when: format.relativeTime(new Date(lastAt)) })
            : t("never")}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          const out = await call<PullResult>("/api/v1/admin/meerkats-pull", "POST");
          if (!out) return;
          if (out.skipped) toast.info(t("skipped", { reason: out.skipped }));
          else if (out.status === "ok")
            toast.success(t("done", { campaigns: out.stats?.campaigns?.campaigns ?? 0, orgs: out.stats?.organizations?.created ?? 0 }));
          else toast.error(t("failed", { error: out.error ?? "unknown error" }));
        }}
      >
        <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /> {busy ? t("running") : t("button")}
      </Button>
    </div>
  );
}
