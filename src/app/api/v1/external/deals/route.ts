import { createHandler } from "@/server/api/factory";
import { ExternalDealsPush } from "@/server/api/schemas";
import { crmSyncService } from "@/server/services/crm-sync.service";

/** Meerkats flow → CRM: upsert deals from a source system (Apollo…), keyed on its deal id. */
export const POST = createHandler({
  auth: "external-key",
  keyScope: "write",
  body: ExternalDealsPush,
  audit: "sync.push_deals",
  handler: (ctx) => crmSyncService.pushDeals(ctx.principal, ctx.body),
});
