import { redirect } from "next/navigation";

/** The Analytics tab was removed; its numbers now live on the dashboard. */
export default function AnalyticsPage() {
  redirect("/dashboard");
}
