/**
 * SIC (Standard Industrial Classification) code → industry name.
 * Apollo gives each organization its SIC codes but its industry field is empty for this
 * project, so the reply review names the industry from the code. Four-digit codes that
 * matter for Capturely's ICP are named exactly; everything else falls back to its
 * two-digit major group.
 */

const EXACT: Record<string, string> = {
  "7371": "Software development and IT services",
  "7372": "Software (prepackaged)",
  "7373": "IT systems integration",
  "7374": "Data processing and hosting",
  "7379": "IT services",
  "7311": "Advertising agencies",
  "7361": "Recruitment agencies",
  "7363": "Staffing agencies",
  "8011": "Doctors' offices and clinics",
  "8021": "Dental offices",
  "8062": "Hospitals",
  "8082": "Home health care",
  "8093": "Outpatient clinics",
  "8111": "Law firms",
  "8221": "Universities and colleges",
  "8299": "Schools and training",
  "8711": "Engineering services",
  "8712": "Architecture firms",
  "8721": "Accounting and bookkeeping",
  "8741": "Management services",
  "8742": "Management consulting",
  "8743": "Public relations",
  "8748": "Business consulting",
  "6021": "Banks",
  "6211": "Investment and brokerage",
  "6282": "Investment advice",
  "6311": "Life insurance",
  "6411": "Insurance agencies and brokers",
  "6531": "Real estate agents and managers",
  "4813": "Telecommunications",
  "2834": "Pharmaceuticals",
  "3841": "Medical devices",
  "5812": "Restaurants",
  "7011": "Hotels",
  "7221": "Photography studios",
  "7335": "Commercial photography",
};

const GROUPS: Array<[number, number, string]> = [
  [1, 9, "Agriculture, forestry and fishing"],
  [10, 14, "Mining"],
  [15, 17, "Construction"],
  [20, 39, "Manufacturing"],
  [40, 47, "Transportation"],
  [48, 48, "Telecommunications"],
  [49, 49, "Utilities"],
  [50, 51, "Wholesale trade"],
  [52, 59, "Retail trade"],
  [60, 62, "Banking and finance"],
  [63, 64, "Insurance"],
  [65, 65, "Real estate"],
  [67, 67, "Holding and investment offices"],
  [70, 70, "Hotels and lodging"],
  [72, 72, "Personal services"],
  [73, 73, "Business services"],
  [75, 76, "Repair services"],
  [78, 79, "Entertainment and recreation"],
  [80, 80, "Healthcare"],
  [81, 81, "Legal services"],
  [82, 82, "Education"],
  [83, 83, "Social services"],
  [84, 84, "Museums and galleries"],
  [86, 86, "Membership organizations and non-profits"],
  [87, 87, "Professional services (engineering, accounting, consulting)"],
  [88, 88, "Private households"],
  [89, 89, "Other services"],
  [91, 97, "Public administration"],
  [99, 99, "Unclassified"],
];

/** First valid 4-digit SIC code in whatever Apollo/Meerkats sent: "8021", 8021, "8021, 8011" or ["8021"]. */
export function normalizeSic(value: unknown): string | null {
  const parts = Array.isArray(value) ? value : value == null ? [] : String(value).split(/[,;|\s]+/);
  for (const p of parts) {
    const digits = String(p).replace(/\D/g, "");
    if (digits.length === 4) return digits;
    if (digits.length === 3) return `0${digits}`;
  }
  return null;
}

/** Industry name for a SIC code, or null when the code is unknown. */
export function sicIndustry(code: string | null | undefined): string | null {
  if (!code) return null;
  if (EXACT[code]) return EXACT[code];
  const major = Number(code.slice(0, 2));
  const group = GROUPS.find(([lo, hi]) => major >= lo && major <= hi);
  return group ? group[2] : null;
}
