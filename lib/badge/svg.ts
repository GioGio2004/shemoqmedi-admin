import "server-only";
import { CROW, CROW_HEIGHT, GLYPHS, SEAL_ARC, SEAL_WORD, TAG_TITLE, UNITS_PER_EM } from "./art";
import { SPINE } from "./spineArt";
import { badgeLine, badgeTier, type AnyBadge, type BadgeTier } from "@/lib/studio/badges";

// Draws an award badge from the artwork (lib/badge/art.ts): the round seal or
// the horizontal tag, light or dark, with its date (or First 100 number) set
// in the same lettering; or the tall spine (lib/badge/spineArt.ts) in the
// award's own colour, without a date. The same drawing as the storefront's lib/badgeSvg.ts
// (keep the two in step), without the motion. Server only: it carries the
// artwork, and only the Studio's admin route (/api/studio/badge) serves it.

export type BadgeShape = "seal" | "tag" | "spine";
export type BadgeTheme = "light" | "dark";

export const SEAL_SIZE = 512;
export const TAG_HEIGHT = 112;

const BLACK = "#0B0B0C";
const WHITE = "#FFFFFF";
const RED = "#E5261A";
const GOLD = "#D9A63A";

type Palette = { bg: string; ink: string; crow: string };

function palette(tier: BadgeTier, theme: BadgeTheme): Palette {
  const dark = theme === "dark";
  const base = { bg: dark ? BLACK : WHITE, ink: dark ? WHITE : BLACK };
  switch (tier) {
    case "SOTM":
      return { ...base, crow: RED };
    case "SOTY":
      // Dark: gold throughout, as designed. Light: gold crow, black lettering (gold text on white is too faint).
      return dark ? { bg: BLACK, ink: GOLD, crow: GOLD } : { ...base, crow: GOLD };
    case "HM":
      return { ...base, crow: dark ? "#C4C7CC" : "#9EA2A8" }; // silver
    default:
      return { ...base, crow: base.ink };
  }
}

/** The small line above the big word on the seal. */
const SEAL_SMALL: Record<BadgeTier, string> = {
  SOTD: "SITE OF THE",
  SOTM: "SITE OF THE",
  SOTY: "SITE OF THE",
  F100: "ONE OF THE FIRST",
  HM: "HONORABLE",
  BSC: "BEST SOLO",
};

const TRACKING = 0.3; // em, small caps (measured from the artwork)
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The crow `width` wide at x, its claws just touching the perch line whose top is at `perchTop`. */
function crowAt(x: number, width: number, perchTop: number) {
  const s = width / 1000;
  return `translate(${x} ${r2(perchTop + 1.2 - CROW_HEIGHT * s)}) scale(${s})`;
}

type Line = { x: number; y: number; size: number; glyphs: { char: string; at: number }[] };

/**
 * A small-caps line: Inter SemiBold at `size` px, baseline `y`. "start" puts
 * the pen at x; "center" centres the advance box on x; "ink" centres the
 * drawn letters on x. Characters without a glyph are skipped.
 */
function caps(text: string, size: number, x: number, y: number, at: "start" | "center" | "ink") {
  const s = size / UNITS_PER_EM;
  const chars = [...text.toUpperCase()].filter((c) => GLYPHS[c]);
  const step = (c: string) => GLYPHS[c][0] + TRACKING * UNITS_PER_EM; // font units
  const total = chars.reduce((w, c) => w + step(c), 0) * s;
  let start = x;
  if (at === "center") start = x - total / 2;
  if (at === "ink") start = x - (total - TRACKING * size) / 2;
  let pen = 0;
  const glyphs: Line["glyphs"] = [];
  for (const c of chars) {
    if (GLYPHS[c][1]) glyphs.push({ char: c, at: Math.round(pen) });
    pen += step(c);
  }
  const line: Line = { x: r2(start), y, size, glyphs };
  return { line, x1: start + total - TRACKING * size };
}

const glyphId = (char: string) => `g${char.codePointAt(0)}`;

function text(line: Line, fill: string) {
  const s = Math.round((line.size / UNITS_PER_EM) * 1e6) / 1e6;
  const letters = line.glyphs.map((g) => `<use href="#${glyphId(g.char)}" x="${g.at}"/>`).join("");
  return `<g fill="${fill}"><g transform="translate(${line.x} ${line.y}) scale(${s} ${-s})">${letters}</g></g>`;
}

/**
 * The spine's ground and ink: the whole tab in the award's colour. The edge
 * is the ground's own colour, except on the off-white Best Solo Creation.
 * The same as the storefront's SPINE_PALETTE (lib/badgeSvg.ts).
 */
const SPINE_PALETTE: Record<BadgeTier, { bg: string; ink: string; edge?: string }> = {
  HM: { bg: "#9EA2A8", ink: BLACK },
  SOTD: { bg: BLACK, ink: WHITE },
  SOTM: { bg: RED, ink: WHITE },
  SOTY: { bg: BLACK, ink: GOLD },
  BSC: { bg: "#F4F1EA", ink: BLACK, edge: "rgba(10,10,10,0.14)" },
  F100: { bg: "#FF4D00", ink: BLACK },
};

/** The spine (180 x 600): its name, a rule, SHEMOQMEDI stacked, the crow on a rule at the foot. It has no theme and no date. */
function spineSvg(tier: BadgeTier) {
  const { bg, ink, edge } = SPINE_PALETTE[tier];
  const e = SPINE.edge;
  const rect = (r: { x: number; y: number; width: number; height: number }) => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${ink}"/>`;
  const body =
    `<rect x="${e / 2}" y="${e / 2}" width="${SPINE.width - e}" height="${SPINE.height - e}" fill="${bg}" stroke="${edge ?? bg}" stroke-width="${e}"/>` +
    `<path fill="${ink}" d="${SPINE.title[tier]}"/>` +
    rect(SPINE.rule) +
    `<path fill="${ink}" d="${SPINE.stack}"/>` +
    `<g><path fill="${ink}" transform="${crowAt(SPINE.crow.x, SPINE.crow.width, SPINE.crow.perchTop)}" d="${CROW}"/></g>` +
    rect(SPINE.perch);
  const { width, height } = SPINE;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`, width, height };
}

/** The badge as a standalone SVG document, with its size in px (seal 512 x 512; tag 112 high, as wide as its text; spine 180 x 600). */
export function badgeSvg({ badge, shape, theme }: { badge: AnyBadge; shape: BadgeShape; theme?: BadgeTheme }) {
  const tier = badge.tier;
  if (shape === "spine") return spineSvg(tier);
  const p = palette(tier, theme ?? badgeTier(tier)?.theme ?? "light");
  const date = badgeLine(badge);
  const lines: Line[] = [];
  let width = SEAL_SIZE;
  let height = SEAL_SIZE;
  let body: string;
  if (shape === "seal") {
    const small = caps(SEAL_SMALL[tier], 19, 256, 325, "center").line;
    const line = caps(date, 15, 256, 457, "ink").line;
    lines.push(small, line);
    body =
      `<circle cx="256" cy="256" r="256" fill="${p.bg}"/>` +
      `<circle cx="256" cy="256" r="247" fill="none" stroke="${p.ink}" stroke-width="3"/>` +
      `<path fill="${p.ink}" d="${SEAL_ARC}"/>` +
      `<g><path fill="${p.crow}" transform="${crowAt(134, 240, 274)}" d="${CROW}"/></g>` +
      `<rect x="100" y="274" width="312" height="3" fill="${p.ink}"/>` +
      text(small, p.ink) +
      `<path fill="${p.ink}" d="${SEAL_WORD[tier]}"/>` +
      text(line, p.ink);
  } else {
    const title = TAG_TITLE[tier];
    const sub = caps(tier === "F100" ? `HONORARY · SHEMOQMEDI.SPACE · ${date}` : `SHEMOQMEDI.SPACE · ${date}`, 10.5, 136.9, 82, "start");
    lines.push(sub.line);
    width = Math.ceil(Math.max(title.right, sub.x1) + 32);
    height = TAG_HEIGHT;
    body =
      `<rect x="1.25" y="1.25" width="${width - 2.5}" height="109.5" rx="18" fill="${p.bg}" stroke="${p.ink}" stroke-width="2.5"/>` +
      `<g><path fill="${p.crow}" transform="${crowAt(30, 84, 80)}" d="${CROW}"/></g>` +
      `<rect x="30" y="80" width="84" height="2" fill="${p.ink}"/>` +
      `<path fill="${p.ink}" d="${title.d}"/>` +
      text(sub.line, p.ink);
  }
  // Each letter's outline once, however often the badge uses it.
  const used = [...new Set(lines.flatMap((l) => l.glyphs.map((g) => g.char)))];
  const defs = used.map((c) => `<path id="${glyphId(c)}" d="${GLYPHS[c][1]}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs>${defs}</defs>${body}</svg>`;
  return { svg, width, height };
}
