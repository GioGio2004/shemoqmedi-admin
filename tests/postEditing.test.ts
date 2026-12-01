/// <reference types="vite/client" />
// Editing a post after it was made (docs/post-editing.md): social.get and the
// MCP get_post describe each media item (size, and for a Studio mockup the
// screenshot it was made from), the listing media to add, and social.update's
// media rules (whole-list replace, story and kind checks, baseMedia, the
// back-to-waiting rule). Making, deleting and listing post pictures is in
// tests/studioPosts.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { mintServiceCredential } from "../convex/lib/tokens";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

const IK = "https://ik.imagekit.io/shemoqmedi";
const HOUR = 60 * 60 * 1000;
const STORY_IMG = `${IK}/social/graphics/story.jpg`;
const FEED_IMG = `${IK}/social/graphics/feed.jpg`;
const SQUARE_IMG = `${IK}/social/graphics/square.jpg`;
const SHOT = `${IK}/listings/paper/paper-cover.webp`;
const LONG_VIDEO = `${IK}/listings/paper/paper-preview.mp4`;
const TALL_OUTSIDE = "https://cdn.example/tall-phone.jpg";
const MOCKUP_IMG = `${IK}/social/graphics/mockup.jpg`;
/** How a Studio mockup was made (convex/lib/mockup.ts): the scene, its framing and the shape it was drawn in. */
const SCENE = { scene: "laptop-float", zoom: 1.2, panX: 0.5, panY: 0.4, focusX: 0.5, focusY: 0, spill: true, format: "portrait" as const };

beforeEach(() => {
  vi.stubEnv("IMAGEKIT_PRIVATE_KEY", "private_test");
  vi.stubEnv("IMAGEKIT_PUBLIC_KEY", "public_test");
  vi.stubEnv("IMAGEKIT_URL_ENDPOINT", IK);
  vi.stubEnv("MCP_SERVICE_SECRET", "test-secret-test-secret-test-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const { listingCover } = await t.run(async (ctx) => {
    await ctx.db.insert("users", { externalId: "admin", name: "Admin", email: "a@example.com", role: "admin", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { externalId: "maker", name: "Maker", email: "m@example.com", createdAt: now, updatedAt: now });
    const image = { kind: "image" as const, contentType: "image/jpeg", size: 200_000, createdAt: now - 1000 };
    await ctx.db.insert("media", { ...image, fileId: "ik-story", url: STORY_IMG, filePath: "/social/graphics/story.jpg", width: 1080, height: 1920 });
    await ctx.db.insert("media", { ...image, fileId: "ik-feed", url: FEED_IMG, filePath: "/social/graphics/feed.jpg", width: 1080, height: 1350 });
    await ctx.db.insert("media", { ...image, fileId: "ik-square", url: SQUARE_IMG, filePath: "/social/graphics/square.jpg", width: 1080, height: 1080 });
    await ctx.db.insert("media", { ...image, fileId: "cdn-tall", url: TALL_OUTSIDE, filePath: "/elsewhere/tall-phone.jpg", width: 1170, height: 2532 });
    await ctx.db.insert("media", {
      kind: "video",
      contentType: "video/mp4",
      size: 4_000_000,
      createdAt: now - 1000,
      fileId: "ik-video",
      url: LONG_VIDEO,
      filePath: "/listings/paper/paper-preview.mp4",
      width: 1080,
      height: 1920,
      durationSec: 75,
    });
    const listingCover = await ctx.db.insert("media", {
      ...image,
      contentType: "image/webp",
      fileId: "ik-cover",
      url: SHOT,
      filePath: "/listings/paper/paper-cover.webp",
      width: 1440,
      height: 900,
    });
    return { listingCover };
  });
  const admin = t.withIdentity({ subject: "admin" });
  const maker = t.withIdentity({ subject: "maker" });
  const token = (await mintServiceCredential("admin"))!;
  return { t, admin, maker, token, listingCover };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function listing(env: Env) {
  const { id } = await env.admin.mutation(api.admin.createListing, {
    title: "Paper Weather",
    tagline: "A studio site",
    url: "https://paper-weather.example",
    categories: ["portfolio"],
    technologies: [],
    region: "global",
    creatorTier: "agency",
    creditName: "Paper Studio",
    coverId: env.listingCover,
    status: "in_voting",
    isClaimed: false,
  });
  const slug = (await env.t.run((ctx) => ctx.db.get(id)))!.slug;
  return { id, slug };
}

// ─────────────────────────────────────────────────────────────────────────────
// Posts
// ─────────────────────────────────────────────────────────────────────────────

describe("a post's media details", () => {
  it("social.get and the MCP get_post give each media item's size and mockup recipe, in media order", async () => {
    const env = await setup();
    // A mockup made in the Studio from the listing's cover: its row names the screenshot and the scene.
    const mockupId = await env.t.run((ctx) =>
      ctx.db.insert("media", {
        kind: "image",
        contentType: "image/jpeg",
        size: 300_000,
        createdAt: Date.now(),
        fileId: "ik-mockup",
        url: MOCKUP_IMG,
        filePath: "/social/graphics/mockup.jpg",
        width: 1440,
        height: 1800,
        mockupOf: env.listingCover,
        mockup: SCENE,
      }),
    );
    const outside = "https://elsewhere.example/a.jpg";
    const post = await env.t.mutation(api.mcp.createPost, {
      token: env.token,
      kind: "announcement",
      captions: { facebook: "FB" },
      media: [
        { kind: "image", url: FEED_IMG, role: "graphic" },
        { kind: "image", url: MOCKUP_IMG, role: "mockup", networks: ["instagram"] },
        { kind: "image", url: outside },
      ],
    });
    const viaMcp = await env.t.query(api.mcp.getPost, { token: env.token, id: post.id });
    expect(viaMcp.mediaDetails.map((d) => d.url)).toEqual([FEED_IMG, MOCKUP_IMG, outside]);
    expect(viaMcp.mediaDetails[0]).toMatchObject({ kind: "image", width: 1080, height: 1350, mockup: null });
    expect(viaMcp.mediaDetails[1]).toMatchObject({ mediaId: mockupId, width: 1440, height: 1800, mockup: { sourceUrl: SHOT, settings: SCENE } });
    // A file we don't hold: nothing is known about it.
    expect(viaMcp.mediaDetails[2]).toEqual({ url: outside, mediaId: null, kind: null, width: null, height: null, durationSec: null, mockup: null });
    expect(await env.admin.query(api.social.get, { id: post.id })).toEqual(viaMcp);
    expect(viaMcp.instagramProblem).toBeNull(); // no Instagram caption
  });

  it("tells early when approval would refuse the media for Instagram", async () => {
    const env = await setup();
    const post = await env.admin.mutation(api.social.create, { kind: "custom", captions: { instagram: "IG" } });
    expect((await env.admin.query(api.social.get, { id: post.id })).instagramProblem).toMatch(/Instagram needs an image or a video/);
    // An image Instagram can't take and ImageKit can't pad (it isn't ours): saved, but flagged (approval refuses it).
    const saved = await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: TALL_OUTSIDE }] });
    expect(saved.instagramProblem).toMatch(/between 4:5 and 1\.91:1/);
    await expect(env.admin.mutation(api.social.approve, { id: post.id })).rejects.toThrow(/between 4:5 and 1\.91:1/);
    expect((await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: FEED_IMG }] })).instagramProblem).toBeNull();
  });

  it("listingMedia gives the post's listing screenshots and video with sizes, nothing without a listing", async () => {
    const env = await setup();
    const { id: listingId } = await listing(env);
    const post = await env.admin.mutation(api.social.create, { kind: "custom", listingId });
    await expect(env.maker.query(api.social.listingMedia, { id: post.id })).rejects.toThrow(/admin/);
    expect(await env.admin.query(api.social.listingMedia, { id: post.id })).toEqual([
      { kind: "image", url: SHOT, role: "screenshot", width: 1440, height: 900, durationSec: null },
    ]);
    const bare = await env.admin.mutation(api.social.create, { kind: "custom" });
    expect(await env.admin.query(api.social.listingMedia, { id: bare.id })).toEqual([]);
  });
});

describe("editing a post's media with social.update", () => {
  it("replaces, reorders, removes and adds by sending the whole list", async () => {
    const env = await setup();
    const post = await env.admin.mutation(api.social.create, {
      kind: "custom",
      media: [
        { kind: "image", url: FEED_IMG, role: "graphic" },
        { kind: "image", url: SQUARE_IMG, role: "graphic", networks: ["threads"] },
      ],
    });
    const base = post.media.map((m) => m.url);
    const reordered = await env.admin.mutation(api.social.update, { id: post.id, media: [post.media[1], post.media[0]], baseMedia: base });
    expect(reordered.media.map((m) => m.url)).toEqual([SQUARE_IMG, FEED_IMG]);
    expect(reordered.media[0].networks).toEqual(["threads"]);
    expect(reordered.mediaDetails.map((d) => d.url)).toEqual([SQUARE_IMG, FEED_IMG]);

    // An edit made from the old order is refused: the media changed meanwhile.
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [post.media[0]], baseMedia: base })).rejects.toThrow(/changed since you opened it/);

    const removed = await env.admin.mutation(api.social.update, { id: post.id, media: [reordered.media[1]], baseMedia: [SQUARE_IMG, FEED_IMG] });
    expect(removed.media).toEqual([{ kind: "image", url: FEED_IMG, role: "graphic" }]);
    const added = await env.admin.mutation(api.social.update, { id: post.id, media: [...removed.media, { kind: "image", url: SHOT, role: "screenshot" }] });
    expect(added.media.map((m) => m.url)).toEqual([FEED_IMG, SHOT]);
    expect((await env.admin.mutation(api.social.update, { id: post.id, media: [] })).media).toEqual([]);
  });

  it("refuses items that are not what they say, a network named twice, or a file that failed its check", async () => {
    const env = await setup();
    const post = await env.admin.mutation(api.social.create, { kind: "custom" });
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "video", url: FEED_IMG }] })).rejects.toThrow(/Item 1 is an image, not a video/);
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: FEED_IMG }, { kind: "image", url: LONG_VIDEO }] })).rejects.toThrow(
      /Item 2 is a video, not an image/,
    );
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: FEED_IMG, networks: ["threads", "threads"] }] })).rejects.toThrow(
      /names a network twice/,
    );
    await env.t.run(async (ctx) => {
      const row = await ctx.db.query("media").withIndex("by_url", (q) => q.eq("url", SQUARE_IMG)).first();
      await ctx.db.patch(row!._id, { invalid: true });
    });
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: SQUARE_IMG }] })).rejects.toThrow(/failed the upload check/);
    // A URL we don't hold is the admin's call (sizes unknown).
    expect((await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: "https://elsewhere.example/a.jpg" }] })).media).toHaveLength(1);
  });

  it("a story is exactly one 9:16 image or a 3-60 s video, checked on every media or placement change", async () => {
    const env = await setup();
    const story = await env.admin.mutation(api.social.create, { kind: "custom", placement: "story" });
    expect(story.media).toEqual([]); // an empty story is still being made
    await expect(env.admin.mutation(api.social.update, { id: story.id, media: [{ kind: "image", url: FEED_IMG }] })).rejects.toThrow(/must be 9:16/);
    await expect(
      env.admin.mutation(api.social.update, { id: story.id, media: [{ kind: "image", url: STORY_IMG }, { kind: "image", url: STORY_IMG }] }),
    ).rejects.toThrow(/exactly one image or video \(this one has 2\)/);
    await expect(env.admin.mutation(api.social.update, { id: story.id, media: [{ kind: "video", url: LONG_VIDEO }] })).rejects.toThrow(/3 to 60 seconds/);
    expect((await env.admin.mutation(api.social.update, { id: story.id, media: [{ kind: "image", url: STORY_IMG }] })).media).toHaveLength(1);

    // Feed → story with feed media is refused; with one 9:16 item it goes through.
    const feed = await env.admin.mutation(api.social.create, { kind: "custom", media: [{ kind: "image", url: FEED_IMG }, { kind: "image", url: SQUARE_IMG }] });
    await expect(env.admin.mutation(api.social.update, { id: feed.id, placement: "story" })).rejects.toThrow(/exactly one image or video/);
    const switched = await env.admin.mutation(api.social.update, { id: feed.id, placement: "story", media: [{ kind: "image", url: STORY_IMG }] });
    expect(switched).toMatchObject({ placement: "story", media: [{ kind: "image", url: STORY_IMG }] });
    // And back to the feed: any media.
    expect((await env.admin.mutation(api.social.update, { id: feed.id, placement: "feed", media: [{ kind: "image", url: FEED_IMG }, { kind: "image", url: SQUARE_IMG }] })).placement).toBe("feed");
  });

  it("changing the graphic of a scheduled or failed post sends it back to waiting; sent posts can't change", async () => {
    vi.useFakeTimers();
    const env = await setup();
    const post = await env.admin.mutation(api.social.create, { kind: "custom", captions: { facebook: "FB" }, media: [{ kind: "image", url: FEED_IMG, role: "graphic" }] });
    const at = Date.now() + 5 * HOUR;
    expect(await env.admin.mutation(api.social.publish, { id: post.id, at })).toMatchObject({ status: "scheduled", scheduledFor: at });
    const job = (await env.t.run((ctx) => ctx.db.get(post.id)))!.publishJobId!;

    const edited = await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: SQUARE_IMG, role: "graphic" }] });
    expect(edited).toMatchObject({ status: "waiting", approvedAt: null, scheduledFor: at, media: [{ url: SQUARE_IMG }] });
    expect((await env.t.run((ctx) => ctx.db.system.get(job)))!.state.kind).toBe("canceled");
    expect((await env.t.run((ctx) => ctx.db.get(post.id)))!.publishJobId).toBeUndefined();

    await env.t.run((ctx) => ctx.db.patch(post.id as Id<"socialPosts">, { status: "failed", error: "Meta said no" }));
    const fixed = await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url: FEED_IMG, role: "graphic" }] });
    expect(fixed).toMatchObject({ status: "waiting", error: null });

    await env.t.run((ctx) => ctx.db.patch(post.id as Id<"socialPosts">, { status: "sent" }));
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [] })).rejects.toThrow(/sent; it can't be changed/);
    await env.t.run((ctx) => ctx.db.patch(post.id as Id<"socialPosts">, { status: "waiting", publishingUntil: Date.now() + 60_000 }));
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [] })).rejects.toThrow(/being published right now/);
  });

  it("the MCP update_post follows the same media rules", async () => {
    const env = await setup();
    const post = await env.t.mutation(api.mcp.createPost, { token: env.token, kind: "custom", placement: "story" });
    await expect(env.t.mutation(api.mcp.updatePost, { token: env.token, id: post.id, media: [{ kind: "image", url: FEED_IMG }] })).rejects.toThrow(/must be 9:16/);
    await expect(env.t.mutation(api.mcp.updatePost, { token: env.token, id: post.id, media: [{ kind: "video", url: STORY_IMG }] })).rejects.toThrow(/an image, not a video/);
    expect((await env.t.mutation(api.mcp.updatePost, { token: env.token, id: post.id, media: [{ kind: "image", url: STORY_IMG }] })).media).toHaveLength(1);
  });
});
