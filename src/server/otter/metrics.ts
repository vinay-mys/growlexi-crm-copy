import { otterFetch } from "./client";

export type MetricsQuery = {
  metrics: string[];
  groupBy?: string[];
  orderBy?: string[];
  dateRange?: string;
  /** Custom range (YYYY-MM-DD), overrides dateRange. */
  startDate?: string;
  endDate?: string;
  limit?: number;
};

/**
 * Lake metrics / semantic layer — powers CRM dashboard tiles
 * (pipeline vs target, win rate, meetings per account, …) once CRM-PG is
 * onboarded as a custom source (seam S1).
 */
export const otterMetrics = {
  catalog: () => otterFetch("/metrics/catalog"),
  query: (q: MetricsQuery) => otterFetch("/metrics/query", { method: "POST", body: q }),
  recommendations: () => otterFetch("/metrics/recommendations"),
};
