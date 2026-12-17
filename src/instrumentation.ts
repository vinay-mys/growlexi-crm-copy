/**
 * Next.js instrumentation — runs ONCE per server process start.
 * Starts the outbox drainer: every application event must reach Otter's
 * webhook (that is what invokes bound automations), so beyond the per-emit
 * kick we drain pending/retryable rows every 30s. Long-lived node server
 * (next start on Render) — a plain interval is reliable here.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  const { publishPending } = await import("@/server/events/publisher");
  const timer = setInterval(() => {
    void publishPending().catch((e) =>
      console.warn("[outbox] drain failed:", e instanceof Error ? e.message : e),
    );
  }, 30_000);
  timer.unref?.();
  console.log("[outbox] background drainer started (30s)");

  // Meerkats pull (organizations + campaign totals): a minute after start, then
  // every 6h. A scheduled pull skips if one ran in the last hour, so restarts
  // (Render free instances wake on traffic) don't pile up pulls.
  const { meerkatsPullService } = await import("@/server/services/meerkats-pull.service");
  const pull = () =>
    void meerkatsPullService
      .run("schedule")
      .then((r) => console.log("[meerkats-pull]", "skipped" in r ? `skipped: ${r.skipped}` : `${r.status}${r.error ? ` (${r.error})` : ""}`))
      .catch((e) => console.warn("[meerkats-pull] failed:", e instanceof Error ? e.message : e));
  setTimeout(pull, 60_000).unref?.();
  setInterval(pull, 6 * 60 * 60 * 1000).unref?.();
  console.log("[meerkats-pull] scheduled (1 min after start, then every 6h)");

  // Reply reviews: every 2 min, categorise and review up to 20 pushed replies
  // nobody has reviewed yet (needs the Anthropic key; one batch at a time).
  const { replyReviewService } = await import("@/server/services/reply-review.service");
  const { anthropicApiKey } = await import("@/server/services/event-definitions.service");
  let reviewing = false;
  const reviewTick = async () => {
    if (reviewing) return;
    reviewing = true;
    try {
      if (!(await anthropicApiKey()).key) return;
      if ((await replyReviewService.unreviewedCount()) === 0) return;
      const r = await replyReviewService.review({ limit: 20 });
      console.log(`[reply-review] reviewed ${r.reviewed}, failed ${r.failed}, ${r.remaining} left`);
    } catch (e) {
      console.warn("[reply-review] failed:", e instanceof Error ? e.message : e);
    } finally {
      reviewing = false;
    }
  };
  setInterval(() => void reviewTick(), 2 * 60 * 1000).unref?.();
  console.log("[reply-review] background reviewer started (2 min)");
}
