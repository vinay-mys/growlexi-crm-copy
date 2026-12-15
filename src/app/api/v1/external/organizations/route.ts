import { createHandler } from "@/server/api/factory";
import { ExternalOrganizationsPush } from "@/server/api/schemas";
import { crmSyncService } from "@/server/services/crm-sync.service";

/** Meerkats flow → CRM: upsert organizations from a source system (Apollo…). Fill-only on a match. */
export const POST = createHandler({
  auth: "external-key",
  keyScope: "write",
  body: ExternalOrganizationsPush,
  audit: "sync.push_organizations",
  handler: (ctx) => crmSyncService.pushOrganizations(ctx.principal, ctx.body),
});
