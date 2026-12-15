import { z } from "zod";
import { createHandler } from "@/server/api/factory";
import { otterChat } from "@/server/otter/chat";
import { otterAutomations } from "@/server/otter/automations";
import { analyticsChatService } from "@/server/services/analytics-chat.service";

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user"]), content: z.string().min(1) }))
    .min(1),
  mode: z.enum(["auto", "analytics", "automation"]).default("auto"),
  model: z.string().optional(),
  run_anyway: z.boolean().optional(),
});

/** Spanish + English cues that the user wants an AUTOMATION, not an answer. */
const AUTOMATION_CUES =
  /\b(automat[ei](?:za|s|ce|on)?|automatizaci[oó]n|automation|workflow|flujo autom|when .{3,60}(then|send|notify|create)|cuando .{3,60}(env[ií]a|avisa|notifica|crea|manda)|cada (d[ií]a|semana|mes|vez)|every (day|week|month|time)|recu[eé]rdame|remind me|schedule|programa(r)? (un|el)|alerta cuando|alert (me )?when)\b/i;

/**
 * THE uniform chat endpoint. One conversation, two capabilities:
 *   analytics  → Otter QueryRouter (answer + rows), model selector honored
 *   automation → Otter FlowAuthor (flow DSL preview; saved via /otter/automations/save)
 * `mode` pins the leg explicitly; `auto` sniffs intent from the latest message.
 */
export const POST = createHandler({
  auth: "session",
  body: Body,
  audit: "chat.turn",
  handler: async (ctx) => {
    const turns = ctx.body.messages.map((m) => m.content.trim());
    const latest = turns[turns.length - 1];

    const wantsAutomation =
      ctx.body.mode === "automation" || (ctx.body.mode === "auto" && AUTOMATION_CUES.test(latest));

    if (wantsAutomation) {
      const [first, ...rest] = turns;
      const request =
        rest.length === 0
          ? first
          : `${first}\n\nREFINEMENTS (apply all, latest wins on conflict):\n${rest
              .map((r, i) => `${i + 1}. ${r}`)
              .join("\n")}`;
      const payload = (await otterAutomations.author(request)) as Record<string, unknown>;
      return { kind: "automation", ...payload };
    }

    // With an Anthropic key set, Claude answers from Meerkats metrics in-app;
    // otherwise fall back to Meerkats' own chat agent.
    if (await analyticsChatService.enabled()) {
      const answer = await analyticsChatService.answer({
        question: latest,
        earlier: turns.slice(0, -1),
        model: ctx.body.model,
      });
      return { kind: "analytics", ...answer };
    }

    const payload = (await otterChat.ask({
      query: latest,
      model: ctx.body.model,
      run_anyway: ctx.body.run_anyway,
    })) as Record<string, unknown>;
    return { kind: "analytics", ...payload };
  },
});
