import { createHandler } from "@/server/api/factory";
import { ReplyReviewRun } from "@/server/api/schemas";
import { replyReviewService } from "@/server/services/reply-review.service";

/** Run the AI review on the given replies, or on the next batch not yet reviewed. */
export const POST = createHandler({
  auth: "session",
  body: ReplyReviewRun,
  audit: "replies.review",
  handler: (ctx) => replyReviewService.review(ctx.body),
});
