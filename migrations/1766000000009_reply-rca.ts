import type { MigrationBuilder } from "node-pg-migrate";

/**
 * Root-cause analysis on reply_reviews. Each negative reply now gets one RCA record:
 * ICP fit first (Good / Poor / Uncertain, judged against the Capturely ICP canvas),
 * copy analysis only when the fit is not poor, the reason the prospect stated kept
 * apart from the cause the AI infers, and one recommendation area. Prospect firmographics
 * (location, industry, headcount, country) come with the push when Meerkats has them.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addColumns("reply_reviews", {
    location: { type: "text" },
    company_industry: { type: "text" },
    company_employees: { type: "integer" },
    country: { type: "text" },
    /** good | poor | uncertain */
    icp_fit: { type: "text" },
    /** the prospect's own reason, in their words; null when they gave none */
    stated_reason: { type: "text" },
    /** targeting | hook | body | cta | sequence | none */
    recommendation_area: { type: "text" },
  });
  pgm.createIndex("reply_reviews", ["icp_fit", "received_at"]);
  pgm.createIndex("reply_reviews", ["recommendation_area", "received_at"]);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropIndex("reply_reviews", ["recommendation_area", "received_at"]);
  pgm.dropIndex("reply_reviews", ["icp_fit", "received_at"]);
  pgm.dropColumns("reply_reviews", [
    "location",
    "company_industry",
    "company_employees",
    "country",
    "icp_fit",
    "stated_reason",
    "recommendation_area",
  ]);
}
