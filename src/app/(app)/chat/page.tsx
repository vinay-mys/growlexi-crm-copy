import { getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { otterChat } from "@/server/otter/chat";
import { otterAutomations } from "@/server/otter/automations";
import { analyticsChatService, CLAUDE_MODELS } from "@/server/services/analytics-chat.service";
import { EVENT_CATALOG, EVENT_KEYS } from "@/server/events/catalog";
import { ChatShell } from "@/components/chat-shell";
import type { BindableEvent } from "@/components/flow-preview";

export const dynamic = "force-dynamic";

type ModelOpt = { value: string; label: string; provider?: string };

/**
 * Curated fallback — same list Otter's listModels falls back to — so the
 * model selector is ALWAYS present, even before the Otter project is wired.
 */
const FALLBACK_MODELS: ModelOpt[] = [
  "anthropic:claude-sonnet-5",
  "openai:gpt-5",
  "google:gemini-3.5-pro",
  "google:gemini-3.5-flash",
].map((v) => ({ value: v, label: v, provider: v.split(":")[0] }));

/** The uniform chat: analytics questions + automation creation in one thread. */
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await getServerPrincipal();
  const t = await getTranslations("chat");
  const sp = await searchParams;
  const initialMode =
    sp.mode === "automation" || sp.mode === "analytics" ? sp.mode : "auto";

  let models: ModelOpt[] = [];
  let events: BindableEvent[] = [];
  // In-app Claude answers analytics questions: offer Claude models, first = default.
  const claude = await analyticsChatService.enabled();
  if (claude) models = CLAUDE_MODELS.map((v) => ({ value: v, label: v, provider: "anthropic" }));
  await Promise.all([
    claude
      ? Promise.resolve()
      : otterChat
          .models()
          .then((r) => {
            const res = r as { models?: ModelOpt[]; data?: ModelOpt[] };
            models = res.models ?? res.data ?? [];
          })
          .catch(() => {}),
    otterAutomations
      .bindableEvents()
      .then((r) => {
        const res = r as { data?: BindableEvent[]; events?: BindableEvent[] };
        events = res.data ?? res.events ?? [];
      })
      .catch(() => {}),
  ]);
  if (models.length === 0) models = FALLBACK_MODELS;

  // local catalog fallback so crm.* triggers are pickable before Otter connects
  const known = new Set(events.map((e) => e.slug));
  for (const key of EVENT_KEYS) {
    if (!known.has(key)) events.push({ slug: key, label: `${key} — ${EVENT_CATALOG[key].description}` });
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ChatShell models={models} events={events} initialMode={initialMode} />
    </div>
  );
}
