// Every award badge the Studio can put on a picture.
//
// A badge on a post picture is one of two things (MockupBadge.award):
//   - a real award's slug ("floema-sotd-2026-12-01"): the site's own award, its
//     art served by the storefront at /badge/<slug>/png, gone if it is revoked;
//   - "any:<TIER>:<value>": any of the six badges, with the date (or First 100
//     number) set by hand, drawn by the Studio itself (/api/studio/badge, admins
//     only). Nothing checks that a site holds it: that is the editor's call.
//
// Safe to import in client components: no artwork here (that is lib/badge/*).

export const BADGE_TIERS = [
  { tier: "SOTD", name: "Site of the Day", theme: "light", value: "day" },
  { tier: "SOTM", name: "Site of the Month", theme: "dark", value: "month" },
  { tier: "SOTY", name: "Site of the Year", theme: "dark", value: "year" },
  { tier: "HM", name: "Honorable Mention", theme: "light", value: "day" },
  { tier: "BSC", name: "Best Solo Creation", theme: "light", value: "day" },
  { tier: "F100", name: "First 100", theme: "dark", value: "number" },
] as const;

export type BadgeTier = (typeof BADGE_TIERS)[number]["tier"];
/** What a tier's badge carries under its name: a day, a month, a year or a First 100 member number. */
export type BadgeValueKind = (typeof BADGE_TIERS)[number]["value"];
export type AnyBadge = { tier: BadgeTier; value: string };

const PREFIX = "any:";

export function badgeTier(tier: string) {
  return BADGE_TIERS.find((t) => t.tier === tier) ?? null;
}

/** A real calendar day, "2026-12-03". */
function isDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/** "2026-12-03" for a day, "2026-12" for a month, "2026" for a year, "001" to "100" for a member number. */
export function validBadgeValue(tier: BadgeTier, value: string) {
  switch (badgeTier(tier)?.value) {
    case "day":
      return isDay(value);
    case "month":
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
    case "year":
      return /^\d{4}$/.test(value);
    case "number":
      return /^(00[1-9]|0[1-9]\d|100)$/.test(value);
    default:
      return false;
  }
}

/** A tier's starting value from a day ("2026-12-03"): that day, its month, its year, or member "001". */
export function badgeValueFor(tier: BadgeTier, day: string) {
  switch (badgeTier(tier)?.value) {
    case "month":
      return day.slice(0, 7);
    case "year":
      return day.slice(0, 4);
    case "number":
      return "001";
    default:
      return day;
  }
}

/** The day a badge's value stands for (the first of its month or year), or null for a member number. */
export function badgeDay(any: AnyBadge) {
  switch (badgeTier(any.tier)?.value) {
    case "day":
      return any.value;
    case "month":
      return `${any.value}-01`;
    case "year":
      return `${any.value}-01-01`;
    default:
      return null;
  }
}

export function anyBadgeRef(tier: BadgeTier, value: string) {
  return `${PREFIX}${tier}:${value}`;
}

/** The tier and value of an "any:<TIER>:<value>" badge; null for a real award's slug or anything malformed. */
export function parseAnyBadge(ref: string): AnyBadge | null {
  if (!ref.startsWith(PREFIX)) return null;
  const [tier, value, ...rest] = ref.slice(PREFIX.length).split(":");
  const known = badgeTier(tier);
  if (!known || rest.length > 0 || value === undefined || !validBadgeValue(known.tier, value)) return null;
  return { tier: known.tier, value };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The line under the award's name, as the storefront's badges set it: "3 Dec 2026", "Dec 2026", "2026", "No. 017". */
export function badgeLine(any: AnyBadge) {
  const kind = badgeTier(any.tier)?.value;
  if (kind === "number") return `No. ${any.value}`;
  if (kind === "year") return any.value;
  const [y, m, d] = any.value.split("-").map(Number);
  return kind === "month" ? `${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]} ${y}`;
}
