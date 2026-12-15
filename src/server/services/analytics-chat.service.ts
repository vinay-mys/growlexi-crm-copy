import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { AppError } from "@/server/api/errors";
import { otterMetrics } from "@/server/otter/metrics";
import { anthropicApiKey } from "./event-definitions.service";

/**
 * Ask AI, analytics leg: Claude answers data questions by querying Meerkats'
 * metrics layer (POST /metrics/query, project key) through one tool. Used
 * when an Anthropic key is set in Admin; Meerkats' own /chat/ask doesn't
 * cover this project's outbound marts.
 */

export const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;
const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 8;
const ROWS_TO_RETURN = 200;
const CATALOG_TTL_MS = 30 * 60 * 1000;

let catalogCache: { at: number; metrics: Record<string, string[]> } | null = null;

async function catalog(): Promise<Record<string, string[]>> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.metrics;
  const res = (await otterMetrics.catalog()) as { metrics?: Record<string, string[]> };
  const metrics = res.metrics ?? {};
  if (Object.keys(metrics).length) catalogCache = { at: Date.now(), metrics };
  return metrics;
}

const SYSTEM = `You answer questions about GrowLexi's outbound lead-generation data for people at the agency. GrowLexi runs cold email for clients on Instantly and EmailBison, triages replies in Master Inbox, and prospects in Apollo.

You can only see data through the query_metrics tool, which runs Meerkats' metrics layer. It returns grouped totals, never individual people or messages: there is no per-contact, per-email or per-reply data, so say so if asked for it.

How the metrics behave (learned from probing them):
- Each query returns at most 5,000 rows. orderBy may only name metrics in the same query: "metric" sorts ascending, "-metric" descending. Use it with a small limit for top/bottom lists.
- Metrics from different marts can't be combined with a groupBy dimension. If Meerkats says the measures span marts, split the query.
- dateRange takes preset names such as last_7_days, last_30_days, last_90_days and today. There is no day or month dimension.
- Only some metrics carry dates. instantly_emails_sent and the Master Inbox reply metrics respond to dateRange; EmailBison metrics and Instantly campaign lifetime metrics return null with a dateRange (they are lifetime totals).
- For replies across all senders, prefer masterinbox_replies_logged and masterinbox_positive_replies: every sender's replies are classified there the same way. Platform-specific reply counts exist but count differently.
- instantly_opportunity_value is a value reps set on Instantly opportunities, grouped by campaign. It is not CRM pipeline.
- Rates you compute yourself (replies / sent) are more reliable than averaging per-row rate metrics.

Answer the question directly first, with the numbers, then one or two lines on how you got them (which metrics, which date range). Keep it short. If the data can't answer the question, say what is missing rather than guessing. Use markdown; a small table is fine when comparing several items.`;

const ToolInput = z.object({
  metrics: z.array(z.string()).min(1).max(10),
  groupBy: z.array(z.string()).max(4),
  orderBy: z.array(z.string()).max(4),
  dateRange: z.string().nullable(),
  limit: z.number().int().min(1).max(5000).nullable(),
});

function tools(metrics: Record<string, string[]>): Anthropic.Beta.BetaTool[] {
  const names = Object.keys(metrics).sort();
  const dims = [...new Set(Object.values(metrics).flat())].sort();
  return [
    {
      name: "query_metrics",
      description:
        "Run one Meerkats metrics query and get grouped totals back as rows. Available metrics and the dimensions each can be grouped by:\n" +
        names.map((m) => `${m}: ${metrics[m].length ? metrics[m].join(", ") : "(no dimensions)"}`).join("\n"),
      strict: true,
      input_schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          metrics: { type: "array", items: { type: "string", enum: names }, description: "Metrics to return." },
          groupBy: { type: "array", items: { type: "string", enum: dims }, description: "Dimensions to group by; [] for one total row." },
          orderBy: { type: "array", items: { type: "string" }, description: 'Metrics to sort by, "-name" for descending; [] for none.' },
          dateRange: { type: ["string", "null"], description: "Preset such as last_7_days, or null for all time." },
          limit: { type: ["integer", "null"], description: "Max rows (1-5000), or null for the default." },
        },
        required: ["metrics", "groupBy", "orderBy", "dateRange", "limit"],
      },
    },
  ];
}

export type AnalyticsAnswer = {
  answer: string;
  rows?: Array<Record<string, unknown>>;
  row_count?: number;
  notes?: string;
  model: string;
};

async function runQuery(raw: unknown): Promise<{ text: string; rows?: Array<Record<string, unknown>>; isError: boolean }> {
  const parsed = ToolInput.safeParse(raw);
  if (!parsed.success) return { text: `Invalid query: ${parsed.error.message}`, isError: true };
  const q = parsed.data;
  try {
    const res = (await otterMetrics.query({
      metrics: q.metrics,
      groupBy: q.groupBy.length ? q.groupBy : undefined,
      orderBy: q.orderBy.length ? q.orderBy : undefined,
      dateRange: q.dateRange ?? undefined,
      limit: q.limit ?? undefined,
    })) as { rows?: Array<Record<string, unknown>>; row_count?: number };
    const rows = res.rows ?? [];
    // Keep the tool result bounded; the model sees the first 500 rows and the count.
    const shown = rows.slice(0, 500);
    return {
      text: JSON.stringify({ row_count: res.row_count ?? rows.length, rows: shown, truncated: rows.length > shown.length }),
      rows,
      isError: false,
    };
  } catch (err) {
    return { text: err instanceof Error ? err.message : "query failed", isError: true };
  }
}

export const analyticsChatService = {
  async enabled(): Promise<boolean> {
    return !!(await anthropicApiKey()).key;
  },

  /** Answers the latest question; earlier questions in the thread are given as context. */
  async answer(input: { question: string; earlier?: string[]; model?: string }): Promise<AnalyticsAnswer> {
    const { key } = await anthropicApiKey();
    if (!key) throw new AppError("internal", "Anthropic API key is not set (Admin → Meerkats.ai integration)");
    const model = (CLAUDE_MODELS as readonly string[]).includes(input.model ?? "") ? input.model! : DEFAULT_MODEL;
    const client = new Anthropic({ apiKey: key });
    const metrics = await catalog();
    if (!Object.keys(metrics).length) throw new AppError("internal", "Meerkats metric catalog is empty or unreachable");

    const question = input.earlier?.length
      ? `Earlier questions in this conversation, for context:\n${input.earlier.map((q) => `- ${q}`).join("\n")}\n\nAnswer this one: ${input.question}`
      : input.question;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
    const toolDefs = tools(metrics);
    // Server-side refusal fallback where the model supports it (not on Haiku 5.5).
    const fallback = model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

    let lastRows: Array<Record<string, unknown>> | undefined;
    let queries = 0;
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create({
          model,
          max_tokens: 16000,
          output_config: { effort: "medium" },
          system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
          tools: toolDefs,
          messages,
          ...fallback,
        });
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError) throw new AppError("internal", "Anthropic rejected the API key");
        if (err instanceof Anthropic.RateLimitError) throw new AppError("rate_limited", "Claude is rate limited, try again shortly");
        if (err instanceof Anthropic.APIError) throw new AppError("internal", `Claude API error ${err.status}: ${err.message}`);
        throw err;
      }

      if (response.stop_reason === "refusal") {
        return { answer: "Claude declined to answer this question.", model };
      }

      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || toolUses.length === 0 || round === MAX_TOOL_ROUNDS) {
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return {
          answer: text || (round === MAX_TOOL_ROUNDS ? "I couldn't finish within the query limit. Try a narrower question." : "No answer."),
          rows: lastRows?.slice(0, ROWS_TO_RETURN),
          row_count: lastRows?.length,
          notes: `Claude (${response.model}) · ${queries} Meerkats ${queries === 1 ? "query" : "queries"}`,
          model,
        };
      }

      // Keep the assistant turn exactly as returned (thinking blocks included), then answer every tool call in one user turn.
      messages.push({ role: "assistant", content: response.content });
      const results = await Promise.all(
        toolUses.map(async (tu): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          if (tu.name !== "query_metrics") {
            return { type: "tool_result", tool_use_id: tu.id, content: `Unknown tool ${tu.name}`, is_error: true };
          }
          queries++;
          const r = await runQuery(tu.input);
          if (!r.isError && r.rows) lastRows = r.rows;
          return { type: "tool_result", tool_use_id: tu.id, content: r.text, is_error: r.isError };
        }),
      );
      messages.push({ role: "user", content: results });
    }
    throw new AppError("internal", "unreachable");
  },
};
