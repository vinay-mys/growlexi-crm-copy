import { createHandler } from "@/server/api/factory";
import { ReplyReviewsPush } from "@/server/api/schemas";
import { replyReviewService } from "@/server/services/reply-review.service";

/** Meerkats flow → CRM: rows of fct_reply_sent_copy (reply + the email it answered), upserted by message id. */
export const POST = createHandler({
  auth: "external-key",
  keyScope: "write",
  body: ReplyReviewsPush,
  audit: "replies.push",
  handler: (ctx) => replyReviewService.push(ctx.body.replies),
});
