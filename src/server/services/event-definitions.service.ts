import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { appSettings, eventDefinitions } from "@/server/db/schema";
import { env } from "@/config";
import { AppError } from "@/server/api/errors";
import { EVENT_CATALOG, EVENT_KEYS } from "@/server/events/catalog";

/**
 * Event definitions = code catalog ∪ admin-created custom events, each with a
 * webhook-delivery toggle. Plus the admin-editable webhook settings (DB wins
 * over env, so rotating a secret is a dashboard save — no redeploy).
 */

export type EventDefinition = {
  key: string;
  description: string;
  enabled: boolean;
  custom: boolean;
};

const EVENT_KEY_RE = /^[a-z0-9_]+(\.[a-z0-9_]+){1,3}$/;

// ── 30s caches (emit + publish hot paths) ────────────────────────────────────
let defsCache: { at: number; byKey: Map<string, EventDefinition> } | null = null;
let settingsCache: { at: number; map: Map<string, string> } | null = null;
const TTL = 30_000;

export function invalidateEventCaches(): void {
  defsCache = null;
  settingsCache = null;
}

async function defsByKey(): Promise<Map<string, EventDefinition>> {
  if (defsCache && Date.now() - defsCache.at < TTL) return defsCache.byKey;
  const rows = await db.select().from(eventDefinitions);
  const byKey = new Map<string, EventDefinition>();
  // catalog first (enabled by default, overridden by a DB row)
  for (const key of EVENT_KEYS) {
    byKey.set(key, { key, description: EVENT_CATALOG[key].description, enabled: true, custom: false });
  }
  for (const r of rows) {
    const base = byKey.get(r.key);
    byKey.set(r.key, {
      key: r.key,
      description: r.description || base?.description || "",
      enabled: r.enabled,
      custom: r.custom,
    });
  }
  defsCache = { at: Date.now(), byKey };
  return byKey;
}

export async function listDefinitions(): Promise<EventDefinition[]> {
  const map = await defsByKey();
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export async function isEventEnabled(key: string): Promise<boolean> {
  const map = await defsByKey();
  return map.get(key)?.enabled ?? true; // unknown keys default on (catalog growth)
}

export async function isKnownEvent(key: string): Promise<boolean> {
  return (await defsByKey()).has(key);
}

export async function setEventEnabled(key: string, enabled: boolean, userId: string | null) {
  const map = await defsByKey();
  const def = map.get(key);
  if (!def) throw AppError.notFound("Event");
  await db
    .insert(eventDefinitions)
    .values({ key, description: def.description, enabled, custom: def.custom, createdBy: userId })
    .onConflictDoUpdate({ target: eventDefinitions.key, set: { enabled, updatedAt: new Date() } });
  invalidateEventCaches();
  return { ...def, enabled };
}

export async function createCustomEvent(key: string, description: string, userId: string | null) {
  if (!EVENT_KEY_RE.test(key)) {
    throw AppError.badRequest("Key must look like platform.entity.action (lowercase, dots)");
  }
  if ((await defsByKey()).has(key)) throw AppError.conflict("Event key already exists");
  await db.insert(eventDefinitions).values({ key, description, enabled: true, custom: true, createdBy: userId });
  invalidateEventCaches();
  return { key, description, enabled: true, custom: true } satisfies EventDefinition;
}

export async function deleteCustomEvent(key: string) {
  const map = await defsByKey();
  const def = map.get(key);
  if (!def) throw AppError.notFound("Event");
  if (!def.custom) throw AppError.badRequest("Catalog events can't be deleted — disable them instead");
  await db.delete(eventDefinitions).where(eq(eventDefinitions.key, key));
  invalidateEventCaches();
  return { deleted: true };
}

// ── webhook settings (DB > env) ──────────────────────────────────────────────
const URL_KEY = "otter_webhook_url";
const SECRET_KEY = "otter_webhook_secret";

export async function settings(): Promise<Map<string, string>> {
  if (settingsCache && Date.now() - settingsCache.at < TTL) return settingsCache.map;
  const rows = await db.select().from(appSettings);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  settingsCache = { at: Date.now(), map };
  return map;
}

export async function webhookConfig(): Promise<{ url: string | null; secret: string | null; source: "db" | "env" | "none" }> {
  const map = await settings();
  const dbUrl = map.get(URL_KEY)?.trim() || null;
  const dbSecret = map.get(SECRET_KEY)?.trim() || null;
  if (dbUrl && dbSecret) return { url: dbUrl, secret: dbSecret, source: "db" };
  const e = env();
  if (e.OTTER_WEBHOOK_URL && e.OTTER_WEBHOOK_SECRET) {
    return { url: e.OTTER_WEBHOOK_URL, secret: e.OTTER_WEBHOOK_SECRET, source: "env" };
  }
  return { url: dbUrl, secret: dbSecret, source: dbUrl || dbSecret ? "db" : "none" };
}

export async function saveWebhookSettings(
  input: { url?: string; secret?: string },
  userId: string | null,
): Promise<void> {
  const upserts: Array<{ key: string; value: string }> = [];
  if (input.url !== undefined) upserts.push({ key: URL_KEY, value: input.url.trim() });
  if (input.secret !== undefined && input.secret.trim() !== "") {
    upserts.push({ key: SECRET_KEY, value: input.secret.trim() });
  }
  for (const u of upserts) {
    await db
      .insert(appSettings)
      .values({ ...u, updatedBy: userId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: u.value, updatedBy: userId, updatedAt: new Date() } });
  }
  invalidateEventCaches();
}

/** Safe view for the admin UI — never echoes the secret. */
export async function webhookSettingsView() {
  const cfg = await webhookConfig();
  return {
    url: cfg.url,
    secretSet: !!cfg.secret,
    source: cfg.source,
  };
}

// ── Meerkats.ai API settings (key + project + base url; DB > env) ────────────
const API_KEY_KEY = "otter_api_key";
const PROJECT_KEY = "otter_project_id";
const BASE_URL_KEY = "otter_api_base_url";

export async function meerkatsApiConfig(): Promise<{
  baseUrl: string;
  apiKey: string | null;
  projectId: string | null;
  source: "db" | "env" | "none";
}> {
  const map = await settings();
  const e = env();
  const baseUrl = map.get(BASE_URL_KEY)?.trim() || e.OTTER_API_BASE_URL;
  const dbKey = map.get(API_KEY_KEY)?.trim() || null;
  const dbProject = map.get(PROJECT_KEY)?.trim() || null;
  if (dbKey && dbProject) return { baseUrl, apiKey: dbKey, projectId: dbProject, source: "db" };
  if (e.OTTER_API_KEY && e.OTTER_PROJECT_ID) {
    return { baseUrl, apiKey: e.OTTER_API_KEY, projectId: e.OTTER_PROJECT_ID, source: "env" };
  }
  return {
    baseUrl,
    apiKey: dbKey ?? e.OTTER_API_KEY ?? null,
    projectId: dbProject ?? e.OTTER_PROJECT_ID ?? null,
    source: "none",
  };
}

export async function saveMeerkatsApiSettings(
  input: { baseUrl?: string; apiKey?: string; projectId?: string },
  userId: string | null,
): Promise<void> {
  const upserts: Array<{ key: string; value: string }> = [];
  if (input.baseUrl !== undefined && input.baseUrl.trim()) upserts.push({ key: BASE_URL_KEY, value: input.baseUrl.trim() });
  if (input.projectId !== undefined && input.projectId.trim()) upserts.push({ key: PROJECT_KEY, value: input.projectId.trim() });
  // key is WRITE-ONLY in the UI — empty string means "keep current"
  if (input.apiKey !== undefined && input.apiKey.trim()) upserts.push({ key: API_KEY_KEY, value: input.apiKey.trim() });
  for (const u of upserts) {
    await db
      .insert(appSettings)
      .values({ ...u, updatedBy: userId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: u.value, updatedBy: userId, updatedAt: new Date() } });
  }
  invalidateEventCaches();
}

/** Safe admin view — key shown as prefix only, never the full secret. */
export async function meerkatsApiSettingsView() {
  const cfg = await meerkatsApiConfig();
  return {
    baseUrl: cfg.baseUrl,
    projectId: cfg.projectId,
    keySet: !!cfg.apiKey,
    keyPrefix: cfg.apiKey ? cfg.apiKey.slice(0, 12) + "…" : null,
    source: cfg.source,
  };
}

// ── Anthropic (Claude) key for Ask AI (DB > env; write-only in the UI) ───────
const ANTHROPIC_KEY_KEY = "anthropic_api_key";

export async function anthropicApiKey(): Promise<{ key: string | null; source: "db" | "env" | "none" }> {
  const map = await settings();
  const dbKey = map.get(ANTHROPIC_KEY_KEY)?.trim() || null;
  if (dbKey) return { key: dbKey, source: "db" };
  const envKey = env().ANTHROPIC_API_KEY ?? null;
  return { key: envKey, source: envKey ? "env" : "none" };
}

/** Empty string means keep the current key. */
export async function saveAnthropicApiKey(apiKey: string | undefined, userId: string | null): Promise<void> {
  if (apiKey === undefined || !apiKey.trim()) return;
  await db
    .insert(appSettings)
    .values({ key: ANTHROPIC_KEY_KEY, value: apiKey.trim(), updatedBy: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: apiKey.trim(), updatedBy: userId, updatedAt: new Date() } });
  invalidateEventCaches();
}

/** Safe admin view: prefix only. */
export async function anthropicSettingsView() {
  const cfg = await anthropicApiKey();
  return { keySet: !!cfg.key, keyPrefix: cfg.key ? cfg.key.slice(0, 10) + "…" : null, source: cfg.source };
}
