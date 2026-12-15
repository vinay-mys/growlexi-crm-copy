/** Display names for outbound sending platforms (Meerkats connector slugs). */
const PLATFORM_LABELS: Record<string, string> = {
  smartlead: "SmartLead",
  instantly: "Instantly",
  emailbison: "EmailBison",
  heyreach: "HeyReach",
  masterinbox: "Master Inbox",
  apollo: "Apollo",
  google: "Google inboxes",
  outlook: "Outlook inboxes",
};

export function platformLabel(p: string) {
  return PLATFORM_LABELS[p] ?? p;
}
