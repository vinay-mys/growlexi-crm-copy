import { createHandler } from "@/server/api/factory";
import { ReplyCategoryUpdate } from "@/server/api/schemas";
import { replyReviewService } from "@/server/services/reply-review.service";

export const GET = createHandler({ auth: "session", handler: (ctx) => replyReviewService.get(ctx.params.id) });

/** A person sets the category; a re-review keeps it. */
export const PATCH = createHandler({
  auth: "session",
  body: ReplyCategoryUpdate,
  audit: "replies.set_category",
  handler: (ctx) => replyReviewService.setCategory(ctx.params.id, ctx.body.category),
});
