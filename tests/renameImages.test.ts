/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { oldListingLabel, splitFileName } from "../convex/lib/imageNames";

// Branded image names (convex/lib/imageNames.ts) and the one-off rename of
// existing files (convex/renameImages.ts).

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const IK = "https://ik.imagekit.io/shemoqmedi";

afterEach(() => vi.unstubAllGlobals());
process.env.IMAGEKIT_URL_ENDPOINT = IK;

describe("old names", () => {
  it("splits ImageKit's suffix and reads the old role", () => {
    expect(splitFileName("nebski-dev-website-cover_EcFzta6uj.webp")).toEqual({
      base: "nebski-dev-website-cover",
      suffix: "_EcFzta6uj",
      ext: ".webp",
    });
    expect(splitFileName("tech-conversion-website-cover_I_NGhtkbR.webp").suffix).toBe("_I_NGhtkbR");
    expect(splitFileName("plain.webp")).toEqual({ base: "plain", suffix: "", ext: ".webp" });
    expect(oldListingLabel("nebski-dev-website-screenshot-2-mockup")).toBe("screenshot-2-mockup");
    expect(oldListingLabel("something-else")).toBeNull();
  });
});

async function setup() {
  const t = convexTest(schema, modules);
  const media = (filePath: string, extra: Record<string, unknown> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("media", {
        fileId: `f${filePath.length}${Math.random().toString(36).slice(2, 8)}`,
        url: `${IK}${filePath}`,
        filePath,
        kind: "image",
        contentType: "image/webp",
        size: 1,
        createdAt: 0,
        ...extra,
      } as never),
    );
  const original = await media("/listings/nebski-dev/nebski-dev-website-cover_EcFzta6uj.webp");
  const cover = await media("/listings/nebski-dev/nebski-dev-website-cover-mockup_AbCdEfGhI.webp", { mockupOf: original });
  const shot = await media("/listings/nebski-dev/nebski-dev-website-screenshot-2_f_kdFOke5.webp");
  const avatar = await media("/listings/jury-nika-kvatsabaia/jury-nika-kvatsabaia-website-avatar_ou_NYGlok.webp");
  const unused = await media("/listings/old/old-website-cover_ZZZZZZZZZ.webp");
  const done = await media("/listings/x/x-portfolio-cover-shemoqmedi-space_QQQQQQQQQ.webp");
  const { id: listingId } = await t.mutation(internal.importer.insertImported, {
    url: "https://nebski.dev",
    title: "nebski-dev",
    tagline: "A site.",
    category: "portfolio",
    technologies: [],
    region: "global",
    creatorTier: "solo",
    creditName: "Nebski",
    status: "in_voting",
    votingDaysLeft: 6,
    isClaimed: false,
    coverId: cover,
    source: "seed",
  });
  await t.run(async (ctx) => {
    await ctx.db.patch(listingId as Id<"listings">, { galleryIds: [shot] });
    // A public photo copy made before the names existed (convex/portraits.ts).
    const userId = await ctx.db.insert("users", {
      externalId: "u1",
      name: "Nebski",
      email: "n@example.com",
      profilePicture: "https://img.clerk.com/a",
      hasImage: true,
      publicPhoto: { source: "https://img.clerk.com/a", url: `${IK}/portraits/portrait_AbCdEfGhIj.jpg`, fileId: "p1" },
      createdAt: 0,
      updatedAt: 0,
    });
    const listing = await ctx.db.get(listingId as Id<"listings">);
    await ctx.db.patch(listing!.creatorId!, { slug: "nebski", claimedBy: userId, isClaimed: true });
    await ctx.db.insert("jurors", { name: "Nika Kvatsabaia", slug: "nika-kvatsabaia", avatarId: avatar, title: "Designer", active: true, joinedAt: 0, updatedAt: 0 } as never);
    await ctx.db.insert("socialPosts", {
      status: "waiting",
      media: [{ kind: "image", url: `${IK}/listings/nebski-dev/nebski-dev-website-cover-mockup_AbCdEfGhI.webp?tr=w-1080` }],
      facts: { cover: `${IK}/listings/nebski-dev/nebski-dev-website-cover-mockup_AbCdEfGhI.webp` },
      createdAt: 0,
    } as never);
  });
  return { t, original, cover, shot, avatar, unused, done };
}

describe("renameImages", () => {
  it("plans branded names and changes nothing in a dry run", async () => {
    const { t, cover } = await setup();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await t.action(internal.renameImages.run, { dryRun: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.alreadyNamed).toBe(1);
    expect(res.skipped).toEqual([{ filePath: "/listings/old/old-website-cover_ZZZZZZZZZ.webp", reason: "nothing uses this file" }]);
    expect(Object.fromEntries(res.planned.map((p) => [p.from, p.to]))).toEqual({
      "/listings/nebski-dev/nebski-dev-website-cover_EcFzta6uj.webp": "nebski-dev-portfolio-cover-shemoqmedi-space_EcFzta6uj.webp",
      "/listings/nebski-dev/nebski-dev-website-cover-mockup_AbCdEfGhI.webp":
        "nebski-dev-portfolio-cover-mockup-shemoqmedi-space_AbCdEfGhI.webp",
      "/listings/nebski-dev/nebski-dev-website-screenshot-2_f_kdFOke5.webp":
        "nebski-dev-portfolio-screenshot-2-shemoqmedi-space_f_kdFOke5.webp",
      "/listings/jury-nika-kvatsabaia/jury-nika-kvatsabaia-website-avatar_ou_NYGlok.webp":
        "nika-kvatsabaia-juror-shemoqmedi-space_ou_NYGlok.webp",
      "/portraits/portrait_AbCdEfGhIj.jpg": "nebski-creator-shemoqmedi-space_AbCdEfGhIj.jpg",
    });
    expect((await t.run((ctx) => ctx.db.get(cover)))!.url).toContain("website-cover-mockup");
  });

  it("renames on ImageKit, then the media row and posts follow; a second run has nothing to do", async () => {
    process.env.IMAGEKIT_PRIVATE_KEY = "private_test";
    const { t, cover } = await setup();
    const calls: { filePath: string; newFileName: string }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response("{}", { status: 200 });
    });
    const res = await t.action(internal.renameImages.run, { dryRun: false });
    expect(res.failed).toEqual([]);
    expect(res.renamed).toHaveLength(5);
    expect(calls).toHaveLength(5);
    expect(calls).toContainEqual({ filePath: "/portraits/portrait_AbCdEfGhIj.jpg", newFileName: "nebski-creator-shemoqmedi-space_AbCdEfGhIj.jpg", purgeCache: false });
    const user = (await t.run((ctx) => ctx.db.query("users").first()))!;
    expect(user.publicPhoto!.url).toBe(`${IK}/portraits/nebski-creator-shemoqmedi-space_AbCdEfGhIj.jpg`);

    const row = (await t.run((ctx) => ctx.db.get(cover)))!;
    expect(row.filePath).toBe("/listings/nebski-dev/nebski-dev-portfolio-cover-mockup-shemoqmedi-space_AbCdEfGhI.webp");
    expect(row.url).toBe(`${IK}${row.filePath}`);
    const post = (await t.run((ctx) => ctx.db.query("socialPosts").first()))!;
    expect(post.media![0].url).toBe(`${row.url}?tr=w-1080`);
    expect((post.facts as { cover: string }).cover).toBe(row.url);

    const again = await t.action(internal.renameImages.run, { dryRun: true });
    expect(again.toRename).toBe(0);
    expect(again.alreadyNamed).toBe(6);
  });

  it("leaves a file alone when ImageKit refuses the rename", async () => {
    process.env.IMAGEKIT_PRIVATE_KEY = "private_test";
    const { t, shot } = await setup();
    vi.stubGlobal("fetch", async () => new Response("nope", { status: 409 }));
    const res = await t.action(internal.renameImages.run, { dryRun: false, limit: 1 });
    expect(res.renamed).toEqual([]);
    expect(res.failed).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(shot)))!.filePath).toContain("-website-screenshot-2_");
  });
});
