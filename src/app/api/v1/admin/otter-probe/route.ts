import { createHandler } from "@/server/api/factory";
import { meerkatsApiConfig } from "@/server/services/event-definitions.service";

/**
 * TEMPORARY diagnostic (admin only): which Meerkats public-API routes return
 * record-level data for this project. Fixed path list, read-only probes
 * (GETs and a `select 1`), and only status + a short snippet come back.
 * Remove once the pull sync is built.
 */
const GETS = [
  "/metrics/catalog", "/zz-no-such-route",
  "/datahub/schema", "/datahub/tables", "/datahub/mart", "/datahub/marts", "/datahub/canonical",
  "/datahub/events", "/datahub/identities", "/datahub/top-persons", "/datahub/sync-status",
  "/tables", "/marts", "/schema", "/cdp/connected-platforms", "/cdp/connector-stats",
  "/cdp/daily-log", "/cdp/persons", "/cdp/top-persons", "/cdp/identities",
  "/records", "/persons", "/contacts", "/leads", "/replies", "/campaigns",
];
const POSTS = [
  "/datahub/sql", "/datahub/query", "/datahub/mart", "/data/sql", "/data/query", "/sql", "/query",
  "/lake/query", "/marts/query", "/tables/query", "/explore/query", "/cdp/query", "/records/query",
];
const SQL = { sql: "select 1 as x", query: "select 1 as x", limit: 1 };

export const GET = createHandler({
  auth: "session",
  roles: ["admin"],
  handler: async () => {
    const { baseUrl, apiKey, projectId } = await meerkatsApiConfig();
    if (!apiKey || !projectId) return { error: "Meerkats integration not configured" };
    const base = baseUrl.replace(/\/$/, "");
    const call = async (method: "GET" | "POST", path: string) => {
      try {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: {
            "X-API-Key": apiKey,
            "X-Project-Id": projectId,
            ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
          },
          body: method === "POST" ? JSON.stringify(SQL) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
        const text = (await res.text()).replace(/\s+/g, " ");
        return { method, path, status: res.status, body: text.slice(0, 300) };
      } catch (err) {
        return { method, path, status: 0, body: err instanceof Error ? err.message : "error" };
      }
    };
    const results = [];
    for (const p of GETS) results.push(await call("GET", p));
    for (const p of POSTS) results.push(await call("POST", p));
    return { results };
  },
});
