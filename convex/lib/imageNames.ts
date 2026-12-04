// File names of the site's public images (4 Dec 2026). Every name says what
// the picture is and ends with the brand, so an image found on its own (Google
// Images, a download, a hotlink) still says where it comes from:
//
//   listing screenshot   nebski-dev-portfolio-cover-shemoqmedi-space.webp
//                        nebski-dev-portfolio-screenshot-2-shemoqmedi-space.webp
//                        nebski-dev-portfolio-cover-mockup-shemoqmedi-space.webp
//   juror photo          nika-kvatsabaia-juror-shemoqmedi-space.webp
//   creator photo copy   sandra-bamboo-creator-shemoqmedi-space.jpg
//
// ImageKit appends a short unique suffix to new uploads (_EcFzta6uj), so a
// replaced file never serves a stale CDN copy; renamed files keep theirs.

import { safeSegment } from "./imagekitSign";
import { isCategory } from "./taxonomy";

export const IMAGE_BRAND = "shemoqmedi-space";

/** `<site>-<category>-<label>-shemoqmedi-space`; the category is left out when unknown. */
export function listingImageBase(site: string, category: string | null | undefined, label: string) {
  const parts = [safeSegment(site, "site"), category && isCategory(category) ? category : null, safeSegment(label, "image", 40)];
  return `${parts.filter(Boolean).join("-")}-${IMAGE_BRAND}`;
}

/** `<name>-juror-shemoqmedi-space`. */
export function jurorImageBase(name: string) {
  return `${safeSegment(name, "juror")}-juror-${IMAGE_BRAND}`;
}

/** `<name>-creator-shemoqmedi-space`. */
export function creatorImageBase(name: string) {
  return `${safeSegment(name, "creator")}-creator-${IMAGE_BRAND}`;
}

/** A file name (with or without suffix and extension) that already follows these rules. */
export function hasImageBrand(fileName: string) {
  return fileName.includes(`-${IMAGE_BRAND}`);
}

/**
 * Splits an ImageKit file name into its base, ImageKit's unique suffix and
 * extension: "nebski-dev-website-cover_EcFzta6uj.webp" →
 * { base: "nebski-dev-website-cover", suffix: "_EcFzta6uj", ext: ".webp" }.
 * ImageKit suffixes are "_" plus 9 or 10 URL-safe characters.
 */
export function splitFileName(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot) : "";
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const m = /^(.*)(_[A-Za-z0-9_-]{9,10})$/.exec(stem);
  return m ? { base: m[1], suffix: m[2], ext } : { base: stem, suffix: "", ext };
}

/**
 * The role a listing image had in its old name: "cover", "screenshot-2",
 * "cover-mockup"... from "<site>-website-<role>". Null when the old name has
 * no "-website-" part.
 */
export function oldListingLabel(base: string) {
  const at = base.lastIndexOf("-website-");
  return at >= 0 ? base.slice(at + "-website-".length) || null : null;
}
