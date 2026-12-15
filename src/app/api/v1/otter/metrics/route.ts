import { z } from "zod";
import { createHandler } from "@/server/api/factory";
import { otterMetrics } from "@/server/otter/metrics";

const Query = z.object({
  metrics: z.array(z.string()).min(1),
  groupBy: z.array(z.string()).optional(),
  orderBy: z.array(z.string()).optional(),
  dateRange: z.string().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

/** White-label proxy: lake metrics query (dashboard tiles). */
export const POST = createHandler({
  auth: "session",
  body: Query,
  handler: (ctx) => otterMetrics.query(ctx.body),
});
