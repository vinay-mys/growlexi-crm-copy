"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type View = {
  baseUrl: string;
  projectId: string | null;
  keySet: boolean;
  keyPrefix: string | null;
  source: "db" | "env" | "none";
  anthropic: { keySet: boolean; keyPrefix: string | null; source: "db" | "env" | "none" };
};

/** Admin: Meerkats.ai API key + project — set/rotate from here, no redeploy. */
export function IntegrationSettingsCard({ view }: { view: View }) {
  const router = useRouter();
  const t = useTranslations("admin.integration");
  const [baseUrl, setBaseUrl] = useState(view.baseUrl);
  const [projectId, setProjectId] = useState(view.projectId ?? "");
  const [apiKey, setApiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/v1/admin/integration", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl,
        projectId,
        ...(apiKey.trim() ? { apiKey } : {}),
        ...(anthropicKey.trim() ? { anthropicApiKey: anthropicKey } : {}),
      }),
    });
    const json = await res.json();
    setBusy(false);
    if (!json.success) {
      setMsg(json.error);
      return;
    }
    setApiKey("");
    setAnthropicKey("");
    setMsg(t("saved"));
    router.refresh();
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">{t("title")}</p>
          <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Badge variant={view.source === "none" ? "destructive" : "outline"}>
          {t(`source.${view.source}`)}
        </Badge>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="space-y-1">
          <Label className="text-xs">{t("baseUrl")}</Label>
          <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://o-api.meerkats.ai/api/public/v1" className="font-mono text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t("projectId")}</Label>
          <Input value={projectId} onChange={(e) => setProjectId(e.target.value)}
            placeholder="project uuid" className="font-mono text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t("apiKey")}</Label>
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            placeholder={view.keySet ? t("keySet", { prefix: view.keyPrefix ?? "" }) : t("keyUnset")}
            className="font-mono text-xs" />
        </div>
      </div>
      <div className="mt-3 space-y-1 lg:w-1/3">
        <Label className="text-xs">{t("anthropicKey")}</Label>
        <Input type="password" value={anthropicKey} onChange={(e) => setAnthropicKey(e.target.value)}
          placeholder={view.anthropic.keySet ? t("keySet", { prefix: view.anthropic.keyPrefix ?? "" }) : t("anthropicUnset")}
          className="font-mono text-xs" autoComplete="off" />
        <p className="text-xs text-muted-foreground">{t("anthropicHelp")}</p>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={busy || !baseUrl.trim() || !projectId.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("save")}
        </Button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
