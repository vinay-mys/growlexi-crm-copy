import { z } from "zod";

/**
 * Central env parsing — the ONLY place process.env is read.
 * Server-only: importing this from client code will throw at build time
 * (DATABASE_URL etc. are not NEXT_PUBLIC_).
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // ── CRM's own Postgres (Neon) ──────────────────────────────────────────────
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  // ── Neon Auth (Better Auth — identity provider, same model as Otter) ──────
  // When unset, both are DERIVED from DATABASE_URL (…neonauth…/<db>/auth).
  NEON_AUTH_URL: z.string().url().optional(),
  NEON_AUTH_JWKS_URL: z.string().url().optional(),
  /** App origin for emailed links (reset redirectTo). */
  APP_URL: z.string().url().default("http://localhost:3400"),
  /** IANA zone for dates in the UI (Render runs UTC). */
  APP_TIMEZONE: z.string().default("UTC"),

  // ── Otter white-label API (S2S, KEY-ONLY — never exposed to the browser) ──
  OTTER_API_BASE_URL: z.string().url().default("https://o-api.meerkats.ai/api/public/v1"),
  OTTER_API_KEY: z.string().optional(), // mk_live_… (secret key = the identity)
  OTTER_PROJECT_ID: z.string().optional(), // the ONE pinned project uuid

  // ── Otter webhook push (S2: events outbox → dedicated DB) ─────────────────
  OTTER_WEBHOOK_URL: z.string().url().optional(), // …/webhooks/dlt/crm/<projectId>
  OTTER_WEBHOOK_SECRET: z.string().optional(), // HMAC signing secret

  // ── Claude (Ask AI answers data questions in-app; DB setting wins) ────────
  ANTHROPIC_API_KEY: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  // Treat empty-string env values as unset (common in .env templates).
  const cleaned = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== ""),
  );
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}
