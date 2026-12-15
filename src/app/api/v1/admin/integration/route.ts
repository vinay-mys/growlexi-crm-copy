import { z } from "zod";
import { createHandler } from "@/server/api/factory";
import {
  anthropicSettingsView,
  meerkatsApiSettingsView,
  saveAnthropicApiKey,
  saveMeerkatsApiSettings,
} from "@/server/services/event-definitions.service";

const Body = z.object({
  baseUrl: z.string().url().optional(),
  projectId: z.string().optional(),
  /** Empty = keep current (write-only field). */
  apiKey: z.string().optional(),
  /** Anthropic key for Ask AI. Empty = keep current (write-only field). */
  anthropicApiKey: z.string().optional(),
});

async function view() {
  return { ...(await meerkatsApiSettingsView()), anthropic: await anthropicSettingsView() };
}

export const GET = createHandler({
  auth: "session",
  roles: ["admin"],
  handler: () => view(),
});

/** Admin: set/rotate the Meerkats.ai API key + project — no redeploy. */
export const PUT = createHandler({
  auth: "session",
  roles: ["admin"],
  body: Body,
  audit: "integration_settings.update",
  handler: async (ctx) => {
    const userId = ctx.principal.kind === "user" ? ctx.principal.user.id : null;
    await saveMeerkatsApiSettings(
      { baseUrl: ctx.body.baseUrl, projectId: ctx.body.projectId, apiKey: ctx.body.apiKey },
      userId,
    );
    await saveAnthropicApiKey(ctx.body.anthropicApiKey, userId);
    return view();
  },
});
