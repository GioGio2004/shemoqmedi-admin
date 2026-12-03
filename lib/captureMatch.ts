// Which listing a capture from the Shemoqmedi Capture extension belongs to,
// by the address of the page it was taken on (components/admin/CaptureInbox.tsx).

/** "https://www.Kencho.ge/work" → "kencho.ge" ("" when it is not an address). */
export function siteHost(url: string): string {
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function sitePath(url: string): string {
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(withScheme).pathname.replace(/\/+$/, "").toLowerCase();
  } catch {
    return "";
  }
}

/**
 * The listing on the same site as the captured page. When several listings
 * share a host (e.g. two projects under one domain), the one whose address
 * the page sits under wins; otherwise the first one.
 */
export function matchListing<T extends { url: string }>(pageUrl: string, listings: readonly T[]): T | null {
  const host = siteHost(pageUrl);
  if (!host) return null;
  const same = listings.filter((l) => siteHost(l.url) === host);
  if (same.length <= 1) return same[0] ?? null;
  const path = sitePath(pageUrl);
  const deepestFirst = [...same].sort((a, b) => sitePath(b.url).length - sitePath(a.url).length);
  return deepestFirst.find((l) => path === sitePath(l.url) || path.startsWith(`${sitePath(l.url)}/`)) ?? same[0];
}
