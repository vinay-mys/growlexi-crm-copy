import { z } from "zod";
import { createHandler } from "@/server/api/factory";
import { AppError } from "@/server/api/errors";
import { db } from "@/server/db/client";
import { ExternalContactsPush } from "@/server/api/schemas";
import { contactService } from "@/server/services/contact.service";
import { crmSyncService } from "@/server/services/crm-sync.service";

/** Look up a contact by email (primary or alias). */
export const GET = createHandler({
  auth: "external-key",
  query: z.object({ email: z.email() }),
  handler: async (ctx) => {
    const c = await contactService.byEmail(db, ctx.query.email);
    if (!c) throw AppError.notFound("Contact");
    return c;
  },
});

/** Meerkats flow → CRM: upsert contacts from a source system (Apollo…). Fill-only on a match. */
export const POST = createHandler({
  auth: "external-key",
  keyScope: "write",
  body: ExternalContactsPush,
  audit: "sync.push_contacts",
  handler: (ctx) => crmSyncService.pushContacts(ctx.principal, ctx.body),
});
