import { otterFetch } from "./client";

/**
 * Automation agents surface — list / runs / logs / run-detail / ops.
 * Rendered inside the CRM's /automations pages (white-label).
 */
export const otterAgents = {
  list: () => otterFetch("/agents"),
  health: () => otterFetch("/agents/health"),
  detail: (agentKey: string) => otterFetch(`/agents/${encodeURIComponent(agentKey)}`),
  runHistory: (params?: { limit?: number }) =>
    otterFetch(`/agents/run-history${params?.limit ? `?limit=${params.limit}` : ""}`),
  /** Every run, test runs included (each row carries is_test). */
  runs: (params?: { limit?: number; page?: number }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.page) qs.set("page", String(params.page));
    const q = qs.toString();
    return otterFetch(`/agents/runs${q ? `?${q}` : ""}`);
  },
  run: (runId: string) => otterFetch(`/agents/runs/${encodeURIComponent(runId)}`),
  runDetail: (agentKey: string) =>
    otterFetch(`/agents/${encodeURIComponent(agentKey)}/automation-run-detail`),
  // ops (write scope + full key on the Otter side)
  trigger: (agentKey: string) =>
    otterFetch(`/agents/${encodeURIComponent(agentKey)}/run`, { method: "POST" }),
  enable: (agentKey: string) =>
    otterFetch(`/agents/${encodeURIComponent(agentKey)}/enable`, { method: "POST" }),
  disable: (agentKey: string) =>
    otterFetch(`/agents/${encodeURIComponent(agentKey)}/disable`, { method: "POST" }),
};
