import { createHandler } from "@/server/api/factory";
import { meerkatsPullService } from "@/server/services/meerkats-pull.service";

/** Recent Meerkats pulls (schedule and manual), newest first. */
export const GET = createHandler({
  auth: "session",
  roles: ["admin"],
  handler: () => meerkatsPullService.recentRuns(),
});

/** Pull now: organizations and campaign totals from Meerkats (project API key). */
export const POST = createHandler({
  auth: "session",
  roles: ["manager", "admin"],
  audit: "meerkats.pull",
  handler: () => meerkatsPullService.run("manual"),
});
