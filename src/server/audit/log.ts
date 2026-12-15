import { db } from "@/server/db/client";
import { auditLog } from "@/server/db/schema";
import type { Principal } from "@/server/auth/types";

const SECRET_FIELD = /(key|secret|token|password)$/i;

/** Masks secret-looking fields (apiKey, secret, …) so keys never reach the audit trail. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SECRET_FIELD.test(k) && typeof v === "string" ? (v ? "[redacted]" : "") : redact(v),
      ]),
    );
  }
  return value;
}

/**
 * Audit trail writer (GDPR requirement). Fire-and-forget from the API
 * factory — never blocks or fails a request.
 */
export async function writeAudit(
  principal: Principal,
  action: string, // e.g. "deal.update"
  entityId: string | null,
  payload: unknown,
): Promise<void> {
  try {
    const [entity] = action.split(".");
    await db.insert(auditLog).values({
      userId: principal.kind === "user" ? principal.user.id : null,
      apiKeyId:
        principal.kind === "api_key" && principal.apiKey.id !== "public"
          ? principal.apiKey.id
          : null,
      action,
      entity: entity ?? action,
      entityId,
      diff: payload ? { after: redact(payload) } : null,
    });
  } catch (err) {
    console.error("[audit] write failed:", err);
  }
}
