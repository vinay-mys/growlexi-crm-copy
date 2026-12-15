import { redirect } from "next/navigation";

/** Renamed to Graph view; keeps old links (and their drill-down) working. */
export default async function ConnectionsRedirect({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const qs = new URLSearchParams(await searchParams).toString();
  redirect(qs ? `/graph?${qs}` : "/graph");
}
