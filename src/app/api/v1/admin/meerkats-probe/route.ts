import { createHandler } from "@/server/api/factory";
import { otterFetch } from "@/server/otter/client";

/**
 * TEMPORARY diagnostic (remove after use): which Meerkats endpoints can read
 * Apollo records with the project key. Fixed candidate list, read-only
 * (GETs and SELECTs), and it returns only status and field names, never data.
 */
const SQL = "select * from dim_apollo_contacts limit 1";
const CANDIDATES: Array<{ path: string; method?: "POST"; body?: unknown }> = [
  { path: "/datahub/schema" },
  { path: "/datahub/tables" },
  { path: "/datahub" },
  { path: "/datahub/sql", method: "POST", body: { sql: SQL } },
  { path: "/datahub/query", method: "POST", body: { sql: SQL } },
  { path: "/sql", method: "POST", body: { sql: SQL } },
  { path: "/data/sql", method: "POST", body: { sql: SQL } },
  { path: "/marts" },
  { path: "/marts/dim_apollo_contacts" },
  { path: "/tables/dim_apollo_contacts" },
  { path: "/records/apollo/contacts" },
  { path: "/apollo/contacts" },
  { path: "/connectors" },
  { path: "/projects/sync-status" },
];

function shape(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) return v.length ? [`${v.length} items`, shape(v[0], depth + 1)] : [];
  if (v && typeof v === "object") {
    if (depth > 2) return "{…}";
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "object" && x !== null ? shape(x, depth + 1) : typeof x]));
  }
  return typeof v;
}

const APOLLO_PATHS = [
  "/connectors/apollo",
  "/connectors/apollo/resources",
  "/connectors/apollo/resources/contacts",
  "/connectors/apollo/records",
  "/connectors/apollo/data",
  "/connectors/apollo/tools",
  "/connectors/apollo/mcp",
];

export const GET = createHandler({
  auth: "session",
  roles: ["admin"],
  handler: async () => {
    const out: unknown[] = [];
    // The Apollo connector's non-secret descriptors (never `values`, which can hold credentials).
    try {
      const res = (await otterFetch("/connectors")) as { connectors?: Array<Record<string, unknown>> };
      const a = res.connectors?.find((c) => c.platform === "apollo");
      out.push({
        apollo: a
          ? {
              connected: a.connected,
              mode: a.mode,
              has_pack: a.has_pack,
              hasStaticResource: a.hasStaticResource,
              resources: a.resources,
              mcp_server_user: shape(a.mcp_server_user),
              note: a.note,
              metricCount: a.metricCount,
              lastSyncAt: a.lastSyncAt,
            }
          : null,
      });
    } catch (err) {
      out.push({ apollo: err instanceof Error ? err.message.slice(0, 200) : "error" });
    }
    for (const path of APOLLO_PATHS) {
      try {
        out.push({ path, ok: true, shape: shape(await otterFetch(path)) });
      } catch (err) {
        out.push({ path, ok: false, error: err instanceof Error ? err.message.slice(0, 160) : "error" });
      }
    }
    return out;
  },
});

const legacyProbe = createHandler({
  auth: "session",
  roles: ["admin"],
  handler: async () => {
    const out = [];
    for (const c of CANDIDATES) {
      try {
        const res = await otterFetch(c.path, { method: c.method, body: c.body });
        out.push({ path: c.path, method: c.method ?? "GET", ok: true, shape: shape(res) });
      } catch (err) {
        out.push({ path: c.path, method: c.method ?? "GET", ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "error" });
      }
    }
    return out;
  },
});
void legacyProbe;
