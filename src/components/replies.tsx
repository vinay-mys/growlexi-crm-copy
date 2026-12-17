"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefreshCw, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi } from "@/components/crm/forms";

const ALL = "__all";

const CATEGORIES = ["remove_me", "hostile", "not_interested", "wrong_person", "not_now", "positive", "auto_reply", "other"] as const;

/** Campaign, channel and text search; each change rewrites the URL so the server page re-renders. */
export function ReplyFilters({ campaigns, channels }: { campaigns: string[]; channels: string[] }) {
  const t = useTranslations("replies");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");

  function set(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === ALL || v === "") next.delete(k);
      else next.set(k, v);
    }
    next.delete("page");
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form
        className="flex min-w-64 flex-1 items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q });
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("search")} className="pl-9" />
        </div>
      </form>
      <Select value={params.get("campaign") ?? ALL} onValueChange={(v) => set({ campaign: v })}>
        <SelectTrigger className="w-64" aria-label={t("campaign")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("allCampaigns")}</SelectItem>
          {campaigns.map((c) => (
            <SelectItem key={c} value={c}>
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.get("channel") ?? ALL} onValueChange={(v) => set({ channel: v })}>
        <SelectTrigger className="w-40" aria-label={t("channel")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("allChannels")}</SelectItem>
          {channels.map((c) => (
            <SelectItem key={c} value={c}>
              {t.has(`channelName.${c}`) ? t(`channelName.${c}`) : c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Review the next batch of replies nobody has reviewed yet. */
export function ReviewNowButton({ pending }: { pending: number }) {
  const t = useTranslations("replies");
  const { call, busy } = useApi();
  return (
    <Button
      size="sm"
      className="w-full"
      disabled={busy || pending === 0}
      onClick={async () => {
        const out = await call<{ reviewed: number; failed: number; remaining: number }>("/api/v1/reply-reviews/review", "POST", { limit: 20 });
        if (out) toast.success(t("reviewedToast", { reviewed: out.reviewed, failed: out.failed, remaining: out.remaining }));
      }}
    >
      <Sparkles className="size-4" /> {busy ? t("reviewing") : t("reviewNow", { count: pending })}
    </Button>
  );
}

/** Run the review again on one reply (keeps a category a person set). */
export function ReReviewButton({ id }: { id: string }) {
  const t = useTranslations("replies");
  const { call, busy } = useApi();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        const out = await call<{ reviewed: number }>("/api/v1/reply-reviews/review", "POST", { ids: [id], limit: 1 });
        if (out) toast.success(out.reviewed ? t("reReviewed") : t("reviewFailed"));
      }}
    >
      <RefreshCw className="size-4" /> {busy ? t("reviewing") : t("reReview")}
    </Button>
  );
}

/** A person's category; the AI never overwrites it. */
export function CategorySelect({ id, value }: { id: string; value: string | null }) {
  const t = useTranslations("replies");
  const { call, busy } = useApi();
  return (
    <Select
      value={value ?? undefined}
      disabled={busy}
      onValueChange={async (v) => {
        const out = await call(`/api/v1/reply-reviews/${id}`, "PATCH", { category: v });
        if (out) toast.success(t("categorySaved"));
      }}
    >
      <SelectTrigger className="w-56" aria-label={t("category")}>
        <SelectValue placeholder={t("pickCategory")} />
      </SelectTrigger>
      <SelectContent>
        {CATEGORIES.map((c) => (
          <SelectItem key={c} value={c}>
            {t(`categoryName.${c}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
