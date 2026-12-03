import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { badgeSvg, SEAL_SIZE, TAG_HEIGHT } from "../lib/badge/svg";
import { BADGE_TIERS, anyBadgeRef, badgeDay, badgeLine, badgeValueFor, parseAnyBadge, validBadgeValue } from "../lib/studio/badges";
import { badgeUrl, defaultBadge } from "../lib/studio/postImage";
import { STOREFRONT_URL } from "../lib/storefront";

// Every award badge in the Studio (lib/studio/badges.ts, lib/badge/svg.ts, /api/studio/badge).

describe("every badge", () => {
  it("offers all six, each with the look it was designed in", () => {
    expect(BADGE_TIERS.map((t) => t.tier)).toEqual(["SOTD", "SOTM", "SOTY", "HM", "BSC", "F100"]);
    expect(Object.fromEntries(BADGE_TIERS.map((t) => [t.tier, t.theme]))).toEqual({ SOTD: "light", SOTM: "dark", SOTY: "dark", HM: "light", BSC: "light", F100: "dark" });
  });

  it("a value is a real day, a month, a year or a member number, by tier", () => {
    expect(validBadgeValue("SOTD", "2026-12-03")).toBe(true);
    expect(validBadgeValue("SOTD", "2026-02-30")).toBe(false);
    expect(validBadgeValue("HM", "2026-12")).toBe(false);
    expect(validBadgeValue("SOTM", "2026-12")).toBe(true);
    expect(validBadgeValue("SOTM", "2026-13")).toBe(false);
    expect(validBadgeValue("SOTY", "2026")).toBe(true);
    expect(validBadgeValue("SOTY", "26")).toBe(false);
    expect(validBadgeValue("F100", "001")).toBe(true);
    expect(validBadgeValue("F100", "100")).toBe(true);
    expect(validBadgeValue("F100", "000")).toBe(false);
    expect(validBadgeValue("F100", "101")).toBe(false);
    expect(validBadgeValue("F100", "7")).toBe(false);
  });

  it("starts from a day: that day, its month, its year, or member 001", () => {
    expect(BADGE_TIERS.map((t) => badgeValueFor(t.tier, "2026-12-03"))).toEqual(["2026-12-03", "2026-12", "2026", "2026-12-03", "2026-12-03", "001"]);
    for (const t of BADGE_TIERS) expect(validBadgeValue(t.tier, badgeValueFor(t.tier, "2026-12-03"))).toBe(true);
  });

  it("round-trips through the badge's award field, and never reads a real award's slug as one", () => {
    for (const t of BADGE_TIERS) {
      const value = badgeValueFor(t.tier, "2026-12-03");
      expect(parseAnyBadge(anyBadgeRef(t.tier, value))).toEqual({ tier: t.tier, value });
    }
    expect(anyBadgeRef("SOTD", "2026-12-03")).toBe("any:SOTD:2026-12-03");
    for (const not of ["floema-sotd-2026-12-01", "", "any:", "any:SOTD", "any:SOTD:", "any:NOPE:2026-12-03", "any:SOTD:2026-12-03:x", "any:SOTM:2026-12-03", "ANY:SOTD:2026-12-03"]) {
      expect(parseAnyBadge(not)).toBeNull();
    }
  });

  it("reads as the storefront's badges do, and names its day", () => {
    expect(badgeLine({ tier: "SOTD", value: "2026-12-03" })).toBe("3 Dec 2026");
    expect(badgeLine({ tier: "SOTM", value: "2026-12" })).toBe("Dec 2026");
    expect(badgeLine({ tier: "SOTY", value: "2026" })).toBe("2026");
    expect(badgeLine({ tier: "F100", value: "017" })).toBe("No. 017");
    expect(badgeDay({ tier: "HM", value: "2026-12-03" })).toBe("2026-12-03");
    expect(badgeDay({ tier: "SOTM", value: "2026-12" })).toBe("2026-12-01");
    expect(badgeDay({ tier: "SOTY", value: "2026" })).toBe("2026-01-01");
    expect(badgeDay({ tier: "F100", value: "017" })).toBeNull();
  });

  it("badgeUrl: a real award comes from the storefront, any other badge from the Studio's own admin route", () => {
    expect(badgeUrl(defaultBadge("floema-sotd-2026-12-01"))).toBe(`${STOREFRONT_URL}/badge/floema-sotd-2026-12-01/png?shape=seal&theme=light`);
    expect(badgeUrl(defaultBadge("any:SOTM:2026-12", "dark"))).toBe("/api/studio/badge?ref=any%3ASOTM%3A2026-12&shape=seal&theme=dark");
    // Malformed: treated as a slug, which the storefront answers with a 404 (no badge is made up).
    expect(badgeUrl({ award: "any:SOTD:tomorrow", shape: "tag", theme: "light" })).toBe(`${STOREFRONT_URL}/badge/any%3ASOTD%3Atomorrow/png?shape=tag&theme=light`);
  });

  it("draws every badge as a seal and as a tag, light and dark", () => {
    const out: string[] = [];
    for (const t of BADGE_TIERS) {
      const badge = { tier: t.tier, value: badgeValueFor(t.tier, "2026-12-03") };
      for (const theme of ["light", "dark"] as const) {
        const seal = badgeSvg({ badge, shape: "seal", theme });
        expect([seal.width, seal.height]).toEqual([SEAL_SIZE, SEAL_SIZE]);
        const tag = badgeSvg({ badge, shape: "tag", theme });
        expect(tag.height).toBe(TAG_HEIGHT);
        expect(tag.width).toBeGreaterThan(250);
        for (const art of [seal, tag]) {
          expect(art.svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}"`)).toBe(true);
          expect(art.svg).not.toMatch(/undefined|NaN/);
          // Every letter it uses is defined once.
          const used = new Set([...art.svg.matchAll(/href="#(g\d+)"/g)].map((m) => m[1]));
          const defined = [...art.svg.matchAll(/<path id="(g\d+)"/g)].map((m) => m[1]);
          expect(new Set(defined)).toEqual(used);
          expect(defined.length).toBe(used.size);
          out.push(art.svg);
        }
      }
      // No theme asked for: the tier's own.
      expect(badgeSvg({ badge, shape: "seal" }).svg).toBe(badgeSvg({ badge, shape: "seal", theme: t.theme }).svg);
    }
    expect(out).toHaveLength(24);
    // A look at them, when asked for: BADGE_SHEET=<file.html> npx vitest run tests/studioBadges.test.ts
    const sheet = process.env.BADGE_SHEET;
    if (sheet) writeFileSync(sheet, `<!doctype html><meta charset="utf-8"><title>badges</title><body style="margin:24px;background:#8a8780;display:flex;flex-wrap:wrap;gap:20px;align-items:center">${out.map((svg) => svg.replace("<svg ", '<svg style="height:150px;width:auto" ')).join("")}</body>`);
  });

  it("draws every badge as a spine: 180 x 600 in its award's own colour, the same whatever the theme", () => {
    const grounds: Record<string, string> = { SOTD: "#0B0B0C", SOTM: "#E5261A", SOTY: "#0B0B0C", HM: "#9EA2A8", BSC: "#F4F1EA", F100: "#FF4D00" };
    for (const t of BADGE_TIERS) {
      const badge = { tier: t.tier, value: badgeValueFor(t.tier, "2026-12-03") };
      const spine = badgeSvg({ badge, shape: "spine" });
      expect([spine.width, spine.height]).toEqual([180, 600]);
      expect(spine.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 600"')).toBe(true);
      expect(spine.svg).not.toMatch(/undefined|NaN|<use /);
      expect(spine.svg).toContain(`fill="${grounds[t.tier]}"`);
      // SOTY keeps a black ground with gold lettering, never a gold ground.
      if (t.tier === "SOTY") expect(spine.svg).toContain('fill="#D9A63A"');
      for (const theme of ["light", "dark"] as const) expect(badgeSvg({ badge, shape: "spine", theme }).svg).toBe(spine.svg);
    }
  });

  it("the artwork stays on the server: only the drawing imports it, and the route is for admins", () => {
    const svg = readFileSync("lib/badge/svg.ts", "utf8");
    expect(svg).toMatch(/^import "server-only";/);
    const route = readFileSync("app/api/studio/badge/route.tsx", "utf8");
    expect(route).toMatch(/getDocsViewer\(\)/);
    expect(route).toMatch(/viewer\.status !== "ok"/);
    expect(route).toMatch(/"Cache-Control": "private/);
    for (const client of ["lib/studio/badges.ts", "lib/studio/postImage.ts", "components/studio/create/PictureEditor.tsx"]) {
      expect(readFileSync(client, "utf8")).not.toMatch(/from "[^"]*badge\/(art|svg)"/);
    }
  });
});
