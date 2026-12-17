import { createHandler } from "@/server/api/factory";
import { ReplyReviewListQuery } from "@/server/api/schemas";
import { replyReviewService } from "@/server/services/reply-review.service";

export const GET = createHandler({
  auth: "session",
  query: ReplyReviewListQuery,
  handler: (ctx) => replyReviewService.list(ctx.query),
});
