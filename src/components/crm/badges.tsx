import { cn } from "@/lib/utils";

/** Stage tints use the "pack" colours (charts & stage tags only). */
const TONE: Record<string, string> = {
  // action centre priority
  high: "bg-danger-tint text-danger",
  medium: "bg-warning-tint text-warning",
  low: "bg-surface-sunken text-ink-muted",
  // deals
  discovery: "bg-surface-sunken text-ink",
  qualified: "bg-navy-tint text-navy-ink",
  proposal: "bg-olive-tint text-olive-ink",
  negotiation: "bg-terracotta-tint text-terracotta-ink",
  won: "bg-success-tint text-success",
  lost: "bg-danger-tint text-danger",
  // orgs
  prospect: "bg-surface-sunken text-ink",
  engaged: "bg-navy-tint text-navy-ink",
  customer: "bg-success-tint text-success",
  churned: "bg-danger-tint text-danger",
  partner: "bg-burgundy-tint text-burgundy-ink",
  // contacts
  lead: "bg-surface-sunken text-ink",
  active: "bg-navy-tint text-navy-ink",
  inactive: "bg-surface-sunken text-ink-muted",
  // meetings
  fathom: "bg-burgundy-tint text-burgundy-ink",
  google_calendar: "bg-navy-tint text-navy-ink",
  manual: "bg-surface-sunken text-ink",
  scheduled: "bg-navy-tint text-navy-ink",
  completed: "bg-success-tint text-success",
  cancelled: "bg-surface-sunken text-ink-muted",
  // reply categories (GrowLexi's own, not Master Inbox labels)
  remove_me: "bg-danger-tint text-danger",
  hostile: "bg-burgundy-tint text-burgundy-ink",
  not_interested: "bg-terracotta-tint text-terracotta-ink",
  wrong_person: "bg-olive-tint text-olive-ink",
  not_now: "bg-navy-tint text-navy-ink",
  positive: "bg-success-tint text-success",
  auto_reply: "bg-surface-sunken text-ink-muted",
  other: "bg-surface-sunken text-ink",
  // ICP fit of a negative reply
  fit_good: "bg-success-tint text-success",
  fit_poor: "bg-danger-tint text-danger",
  fit_uncertain: "bg-warning-tint text-warning",
};

export function Pill({ value, label, className }: { value: string; label: string; className?: string }) {
  return <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-caption font-medium whitespace-nowrap", TONE[value] ?? "bg-surface-sunken text-ink", className)}>{label}</span>;
}
