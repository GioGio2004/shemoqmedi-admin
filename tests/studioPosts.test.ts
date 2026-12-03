/// <reference types="vite/client" />
// Posts made in the Studio after the design engine and the reel editor went:
// deleting a post (social.remove; a deleted new-listing or award post is never
// queued again), what Create reads about a site (social.site), post pictures
// (media.socialUploadAuth, registerSocial with a mockup's recipe, recentSocial),
// post videos on R2 (media.socialVideoUploadUrl, registerSocialVideo,
// verifySocialVideo) and the pure helpers behind the editor (mediaEdit,
// postImage, postVideo, upload). fetch is faked: nothing leaves the test.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import * as mcpModule from "../convex/mcp";
import { SOCIAL_FOLDER, SOCIAL_MAX_HEIGHT, SOCIAL_MAX_WIDTH, SOCIAL_VIDEO_MAX_BYTES } from "../convex/media";
import { UPLOAD_V2_URL } from "../convex/lib/imagekitSign";
import { vMockupFormat } from "../convex/lib/mockup";
import { R2_KEY, R2_LISTING_KEY, R2_SOCIAL_KEY } from "../convex/lib/r2";
import { STORY_RATIO } from "../convex/lib/socialApi";
import { TIER_NAMES } from "../convex/lib/awards";
import { mintServiceCredential } from "../convex/lib/tokens";
import { STOREFRONT_URL } from "../lib/storefront";
import {
  IG_MAX_RATIO,
  IG_MIN_RATIO,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_HEIGHT,
  UPLOAD_MAX_SIDE,
  editResetText,
  firstVideoIndex,
  fitSide,
  isReelItem,
  isStoryShape,
  itemTitle,
  mockupLabel,
  uploadAsIs,
  videoChipText,
  type MediaDetail,
  type MediaItem,
  type MockupOf,
} from "../components/studio/queue/mediaEdit";
import { uploadDeviceImage, uploadMadePicture } from "../components/studio/queue/upload";
import { BADGE_SIZE_MAX, BADGE_SIZE_MIN, FEED_SHAPES, SPINE_SIZE_MIN, SHAPES, VIDEO_SIZES, ZOOM_MAX, ZOOM_OUT_MIN, badgeBox, badgeSizeMin, badgeUrl, defaultBadge, frameScene, minZoom, type MockupFormat } from "../lib/studio/postImage";
import { POST_VIDEO_INPUT_MAX, POST_VIDEO_MAX_BYTES, postVideoProblem } from "../lib/studio/postVideo";
import { bitrateFor, plainSize } from "../lib/mockup/video";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

const IK = "https://ik.imagekit.io/shemoqmedi";
const R2 = "https://pub-test.r2.dev";
const META = "EAAG-meta-page-token-1234567890";
const HOUR = 60 * 60 * 1000;
const MB = 1024 * 1024;

/** How a mockup was made (convex/lib/mockup.ts vMockup): the scene and its framing, as a listing cover has them. */
const COVER_SCENE = { scene: "laptop-float", zoom: 1.2, panX: 0.5, panY: 0.4, focusX: 0.5, focusY: 0, spill: true, fit: "width" as const, bg: "#f4f1ea" };
/** A Studio post picture also keeps the shape it was drawn in and its award badge. */
const SCENE = { ...COVER_SCENE, format: "portrait" as const, badge: defaultBadge("floema-sotd-2026-12-01") };

beforeEach(() => {
  // Fake timers keep scheduled jobs (upload checks, publish runs, pushes) queued until a test drains them.
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-02T08:00:00Z"));
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  vi.stubEnv("MCP_SERVICE_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("SOCIAL_WAIT_SCALE", "0");
  vi.stubEnv("SITE_URL", "");
  vi.stubEnv("IMAGEKIT_PRIVATE_KEY", "private_test");
  vi.stubEnv("IMAGEKIT_PUBLIC_KEY", "public_test");
  vi.stubEnv("IMAGEKIT_URL_ENDPOINT", IK);
  vi.stubEnv("R2_ACCOUNT_ID", "acct123");
  vi.stubEnv("R2_ACCESS_KEY_ID", "AKIATEST");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
  vi.stubEnv("R2_BUCKET", "shemoqmedi-media");
  vi.stubEnv("R2_PUBLIC_URL", R2);
  vi.stubEnv("META_PAGE_ACCESS_TOKEN", "");
  vi.stubEnv("THREADS_ACCESS_TOKEN", "");
  vi.stubEnv("LINKEDIN_ACCESS_TOKEN", "");
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in tests")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────────────────────
// Setup
// ─────────────────────────────────────────────────────────────────────────────

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const adminId = await t.run(async (ctx) => {
    await ctx.db.insert("users", { externalId: "member", name: "Member", email: "member@example.com", createdAt: now, updatedAt: now });
    return await ctx.db.insert("users", { externalId: "admin", name: "Giorgi Admin", email: "admin@example.com", role: "admin", createdAt: now, updatedAt: now });
  });
  return { t, adminId, admin: t.withIdentity({ subject: "admin" }), member: t.withIdentity({ subject: "member" }) };
}
type Env = Awaited<ReturnType<typeof setup>>;

const drain = (env: Env) => env.t.finishAllScheduledFunctions(vi.runAllTimers);
const posts = (env: Env) => env.t.run((ctx) => ctx.db.query("socialPosts").collect());
const postRow = (env: Env, id: Id<"socialPosts">) => env.t.run((ctx) => ctx.db.get(id));
const mediaRowOf = (env: Env, id: Id<"media">) => env.t.run((ctx) => ctx.db.get(id));
const deleted = (env: Env) => env.t.run((ctx) => ctx.db.query("socialDeleted").collect());
const jobState = async (env: Env, id: Id<"_scheduled_functions">) => (await env.t.run((ctx) => ctx.db.system.get(id)))!.state.kind;

/** One tick later, so the next row is clearly newer (lists are newest first). */
const tick = () => vi.setSystemTime(Date.now() + 1000);

let n = 0;
/** An ImageKit image row, as the listing form or the Studio stored it. */
async function image(env: Env, path: string, extra: { width?: number; height?: number; invalid?: boolean; contentType?: string } = {}) {
  n += 1;
  const row = { fileId: `ikfile${n}`, url: `${IK}${path}`, filePath: path, kind: "image" as const, contentType: "image/webp", size: 200_000, createdAt: Date.now(), ...extra };
  const id = await env.t.run((ctx) => ctx.db.insert("media", row));
  return { id, url: row.url };
}

/** A public, unclaimed site with a cover (and what else is passed). */
async function site(env: Env, extra: { galleryIds?: Id<"media">[]; videoId?: Id<"media">; coverId?: Id<"media"> | Id<"_storage">; title?: string } = {}) {
  n += 1;
  const title = extra.title ?? `Site ${n}`;
  const coverId = extra.coverId ?? (await image(env, `/listings/site-${n}/site-${n}-website-cover.webp`, { width: 1440, height: 900 })).id;
  const { id, slug } = await env.admin.mutation(api.admin.createListing, {
    title,
    tagline: "Furniture, quietly.",
    url: `https://site-${n}.example`,
    categories: ["portfolio"],
    technologies: [],
    region: "global",
    creatorTier: "agency",
    creditName: `Studio ${n}`,
    coverId,
    galleryIds: extra.galleryIds,
    videoId: extra.videoId,
    status: "in_voting",
    isClaimed: false,
  });
  return { id, slug, title };
}

async function award(env: Env, listing: { id: Id<"listings">; slug: string }, tier: "HM" | "SOTD" | "SOTM" | "F100", extra: { status?: "active" | "revoked"; date?: string } = {}) {
  const date = extra.date ?? "2026-12-01";
  const slug = `${listing.slug}-${tier.toLowerCase()}-${date}`;
  const id = await env.t.run((ctx) =>
    ctx.db.insert("awards", {
      listingId: listing.id,
      tier,
      period: date,
      date,
      score: 8.1,
      slug,
      status: extra.status ?? "active",
      source: "manual",
      reason: "test",
      createdAt: Date.now(),
    }),
  );
  return { id, slug, date };
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

/** A Facebook Page that takes text posts; returns the messages it was sent. */
function fakeFacebook() {
  vi.stubEnv("META_PAGE_ACCESS_TOKEN", META);
  const published: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      const url = new URL(req.url);
      if (url.host === "graph.facebook.com" && req.headers.get("authorization") === `Bearer ${META}`) {
        if (req.method === "GET" && url.pathname === "/v26.0/me") return json({ id: "PAGE1", name: "Shemoqmedi" });
        if (req.method === "GET" && url.pathname === "/v26.0/PAGE1") return json({ instagram_business_account: { id: "IG1", username: "shemoqmedi" } });
        if (req.method === "POST" && url.pathname === "/v26.0/PAGE1/feed") {
          published.push(new URLSearchParams(await req.text()).get("message") ?? "");
          return json({ id: `PAGE1_F${published.length}` });
        }
      }
      return new Response(`unexpected ${req.method} ${url}`, { status: 599 });
    }),
  );
  return published;
}

// ─────────────────────────────────────────────────────────────────────────────
// Deleting a post
// ─────────────────────────────────────────────────────────────────────────────

describe("social.remove", () => {
  const make = async (env: Env, text: string) => (await env.admin.mutation(api.social.create, { kind: "custom", captions: { facebook: text } })).id;

  it("deletes a waiting, scheduled, sent, failed or rejected post; a deleted scheduled post is never published", async () => {
    const published = fakeFacebook();
    const env = await setup();

    // Waiting.
    const waiting = await make(env, "Waiting");
    expect(await env.admin.mutation(api.social.remove, { id: waiting })).toBeNull();
    expect(await postRow(env, waiting)).toBeNull();
    await expect(env.admin.query(api.social.get, { id: waiting })).rejects.toThrow(/Post not found/);
    await expect(env.admin.mutation(api.social.remove, { id: waiting })).rejects.toThrow(/Post not found/);

    // Scheduled: two posts for the same time, one of them deleted before it.
    const at = Date.now() + 3 * HOUR;
    const gone = await make(env, "Deleted before its time");
    const kept = await make(env, "Kept");
    expect(await env.admin.mutation(api.social.publish, { id: gone, at })).toMatchObject({ status: "scheduled", scheduledFor: at });
    await env.admin.mutation(api.social.publish, { id: kept, at });
    const { publishJobId: job, publishRun: run } = (await postRow(env, gone))!;
    expect(await jobState(env, job!)).toBe("pending");
    await env.admin.mutation(api.social.remove, { id: gone });
    expect(await postRow(env, gone)).toBeNull();
    expect(await jobState(env, job!)).toBe("canceled");
    await drain(env);
    expect(published).toEqual(["Kept"]);
    // A run that had already started finds no post to claim.
    expect(await env.t.action(internal.publish.post, { postId: gone, run: run! })).toBeNull();
    expect(published).toEqual(["Kept"]);

    // Sent: the Studio's record goes (what went out stays on the network).
    expect(await postRow(env, kept)).toMatchObject({ status: "sent", results: [expect.objectContaining({ network: "facebook", status: "sent" })] });
    await env.admin.mutation(api.social.remove, { id: kept });
    expect(await postRow(env, kept)).toBeNull();

    // Failed.
    const failed = await make(env, "Failed");
    await env.t.run((ctx) => ctx.db.patch(failed, { status: "failed", error: "Facebook: no", results: [{ network: "facebook", status: "failed", error: "no", at: Date.now() }] }));
    await env.admin.mutation(api.social.remove, { id: failed });

    // Rejected.
    const rejected = await make(env, "Rejected");
    await env.admin.mutation(api.social.reject, { id: rejected, note: "Not this one" });
    expect((await postRow(env, rejected))!.status).toBe("rejected");
    await env.admin.mutation(api.social.remove, { id: rejected });

    expect(await posts(env)).toEqual([]);
    // Posts an admin made are not remembered: nothing would queue them again.
    expect(await deleted(env)).toEqual([]);
  });

  it("refuses a post that is being published, and deletes it once the run is over", async () => {
    const env = await setup();
    const id = await make(env, "Busy");
    await env.admin.mutation(api.social.publish, { id, at: Date.now() + HOUR });
    const job = (await postRow(env, id))!.publishJobId!;
    // A publish run holds the post (publish.begin's lease).
    await env.t.run((ctx) => ctx.db.patch(id, { publishingUntil: Date.now() + 5 * 60_000 }));
    expect((await env.admin.query(api.social.get, { id })).publishing).toBe(true);
    await expect(env.admin.mutation(api.social.remove, { id })).rejects.toThrow(/being published right now; wait a few minutes, then delete it/);
    expect(await postRow(env, id)).toMatchObject({ status: "scheduled" });
    expect(await jobState(env, job)).toBe("pending");

    // The lease ran out (the run ended or died): now it can go.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await env.admin.mutation(api.social.remove, { id });
    expect(await postRow(env, id)).toBeNull();
    expect(await jobState(env, job)).toBe("canceled");
  });

  it("is for admins only, and the MCP connector has no way to delete a post", async () => {
    const env = await setup();
    const id = await make(env, "Mine");
    await expect(env.member.mutation(api.social.remove, { id })).rejects.toThrow(/admin/);
    await expect(env.t.mutation(api.social.remove, { id })).rejects.toThrow(/Unauthenticated/);
    expect(await postRow(env, id)).not.toBeNull();

    expect(Object.keys(mcpModule).filter((name) => /delete|remove/i.test(name) && /post/i.test(name))).toEqual([]);
    const server = readFileSync(new URL("../lib/mcp/server.ts", import.meta.url), "utf8");
    const tools = [...server.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect(tools).toContain("reject_post");
    expect(tools.filter((name) => /^(delete|remove)_post/.test(name))).toEqual([]);
  });

  it("a request Claude made to publish a post that was deleted since can't be approved", async () => {
    const env = await setup();
    const token = (await mintServiceCredential("admin"))!;
    const id = await make(env, "Asked, then deleted");
    const asked = await env.t.mutation(api.mcp.publishPost, { token, id });
    expect(asked.status).toBe("pending");
    await env.admin.mutation(api.social.remove, { id });

    // The request is still listed, marked as changed, and approving it publishes nothing.
    const [waiting] = await env.admin.query(api.pendingActions.list, {});
    expect(waiting).toMatchObject({ id: asked.pendingActionId, kind: "publish_post", status: "pending", changed: true });
    await expect(env.admin.mutation(api.pendingActions.approve, { id: asked.pendingActionId })).rejects.toThrow(/The post is gone/);
    expect(await posts(env)).toEqual([]);
  });

  it("a deleted new-listing post is not queued again by queueNewListings", async () => {
    const env = await setup();
    const s = await site(env);
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(1);
    const [post] = await posts(env);
    expect(post).toMatchObject({ kind: "new_listing", status: "waiting", listingId: s.id });

    const before = Date.now();
    await env.admin.mutation(api.social.remove, { id: post._id });
    expect(await posts(env)).toEqual([]);
    const marks = await deleted(env);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ kind: "new_listing", listingId: s.id, deletedBy: env.adminId });
    expect(marks[0].awardId).toBeUndefined();
    expect(marks[0].deletedAt).toBeGreaterThanOrEqual(before);
    expect(marks[0].deletedAt).toBeLessThan(before + 1000);

    // The cron runs again (the site is still fresh): nothing comes back.
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(0);
    vi.setSystemTime(Date.now() + 26 * HOUR);
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(0);
    expect(await posts(env)).toEqual([]);

    // Another site that goes public still gets its post.
    const other = await site(env);
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(1);
    expect((await posts(env)).map((p) => p.listingId)).toEqual([other.id]);
  });

  it("deleting another kind of post about a site does not stop its new-listing post", async () => {
    const env = await setup();
    const s = await site(env);
    const custom = await env.admin.mutation(api.social.create, { kind: "custom", listingId: s.id });
    // The post names its listing by id too (the Studio opens Create and the listing from it).
    expect(custom.listing).toEqual({ id: s.id, slug: s.slug, title: s.title });
    await env.admin.mutation(api.social.remove, { id: custom.id });
    expect(await deleted(env)).toEqual([]);
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(1);
  });

  it("a deleted award post is not queued again by queueAward", async () => {
    const env = await setup();
    const s = await site(env);
    const sotd = await award(env, s, "SOTD");
    const id = (await env.t.mutation(internal.social.queueAward, { awardId: sotd.id }))!;
    expect(await postRow(env, id)).toMatchObject({ kind: "award", awardId: sotd.id, listingId: s.id, status: "waiting" });
    expect(await env.t.mutation(internal.social.queueAward, { awardId: sotd.id })).toBeNull(); // once per award

    await env.admin.mutation(api.social.remove, { id });
    const marks = await deleted(env);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ kind: "award", awardId: sotd.id, listingId: s.id, deletedBy: env.adminId });
    expect(await env.t.mutation(internal.social.queueAward, { awardId: sotd.id })).toBeNull();
    expect(await posts(env)).toEqual([]);

    // Another award of the same site is still announced, and the site's new-listing post is untouched by it.
    const hm = await award(env, s, "HM");
    expect(await env.t.mutation(internal.social.queueAward, { awardId: hm.id })).not.toBeNull();
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(1);
    expect((await posts(env)).map((p) => p.kind).sort()).toEqual(["award", "new_listing"]);
  });

  it("an older award row (no kind) counts as an award post when it is deleted", async () => {
    const env = await setup();
    const s = await site(env);
    const hm = await award(env, s, "HM");
    const id = await env.t.run((ctx) =>
      ctx.db.insert("socialPosts", {
        awardId: hm.id,
        status: "skipped",
        createdAt: Date.now(),
        payload: { text: "HM", url: "https://x.example", screenshotUrl: null, studioName: "S", studioTag: null },
      }),
    );
    await env.admin.mutation(api.social.remove, { id });
    expect(await deleted(env)).toEqual([expect.objectContaining({ kind: "award", awardId: hm.id })]);
    expect(await env.t.mutation(internal.social.queueAward, { awardId: hm.id })).toBeNull();
  });

  it("deleting the listing also forgets the posts that were deleted for it", async () => {
    const env = await setup();
    const s = await site(env);
    const hm = await award(env, s, "HM", { status: "revoked" });
    expect(await env.t.mutation(internal.social.queueNewListings, {})).toBe(1);
    const [post] = await posts(env);
    await env.admin.mutation(api.social.remove, { id: post._id });
    // An award post deleted earlier (remembered by its award only), for an award that is revoked by now.
    await env.t.run((ctx) => ctx.db.insert("socialDeleted", { kind: "award", awardId: hm.id, deletedAt: Date.now() }));
    // Another site's deleted post is not this listing's to forget.
    const other = await site(env);
    await env.t.run((ctx) => ctx.db.insert("socialDeleted", { kind: "new_listing", listingId: other.id, deletedAt: Date.now() }));
    expect(await deleted(env)).toHaveLength(3);

    await env.admin.mutation(api.listings.remove, { id: s.id });
    expect(await deleted(env)).toEqual([expect.objectContaining({ kind: "new_listing", listingId: other.id })]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// What Create reads about a site
// ─────────────────────────────────────────────────────────────────────────────

describe("social.site", () => {
  it("gives the site's texts, its pictures (cover first), its preview video and its active awards, highest first", async () => {
    const env = await setup();
    const cover = await image(env, "/listings/floema/floema-website-cover.webp", { width: 1440, height: 900 });
    const shot = await image(env, "/listings/floema/floema-website-screenshot-2.webp", { width: 1440, height: 3200 });
    const broken = await image(env, "/listings/floema/floema-website-screenshot-3.webp", { width: 1440, height: 900 });
    const key = "listings/floema/floema-website-preview-0123456789.mp4";
    const videoId = await env.t.run((ctx) =>
      ctx.db.insert("media", { store: "r2", fileId: key, url: `https://old-bucket.example/${key}`, filePath: `/${key}`, kind: "video", contentType: "video/mp4", size: 3_000_000, width: 1280, height: 720, durationSec: 24.5, createdAt: Date.now() }),
    );
    const s = await site(env, { title: "Floema", coverId: cover.id, galleryIds: [shot.id, broken.id], videoId });
    // A screenshot that failed its upload check is not offered.
    await env.t.run((ctx) => ctx.db.patch(broken.id, { invalid: true }));
    // Queued lowest first, so the order below is the rule's, not the table's.
    const hm = await award(env, s, "HM", { date: "2026-11-28" });
    const f100 = await award(env, s, "F100", { date: "2026-11-29" });
    await award(env, s, "SOTM", { date: "2026-11-30", status: "revoked" });
    const sotd = await award(env, s, "SOTD", { date: "2026-12-01" });

    const listing = (await env.t.run((ctx) => ctx.db.get(s.id)))!;
    expect(await env.admin.query(api.social.site, { listingId: s.id })).toEqual({
      id: s.id,
      slug: s.slug,
      title: "Floema",
      studio: listing.creditName,
      tagline: "Furniture, quietly.",
      url: listing.url,
      pageUrl: `https://www.shemoqmedi.space/sites/${s.slug}`,
      images: [
        { url: cover.url, role: "cover", width: 1440, height: 900, sourceUrl: null },
        { url: shot.url, role: "screenshot", width: 1440, height: 3200, sourceUrl: null },
      ],
      // R2 rows follow R2_PUBLIC_URL.
      video: { url: `${R2}/${key}`, width: 1280, height: 720, durationSec: 24.5, sourceUrl: null },
      awards: [
        { slug: sotd.slug, tier: "SOTD", name: TIER_NAMES.SOTD, date: "2026-12-01" },
        { slug: hm.slug, tier: "HM", name: TIER_NAMES.HM, date: "2026-11-28" },
        { slug: f100.slug, tier: "F100", name: TIER_NAMES.F100, date: "2026-11-29" },
      ],
    });
  });

  it("names the screenshot behind a mockup cover, so it can go in another scene", async () => {
    const env = await setup();
    const cover = await image(env, "/listings/sufra/sufra-website-cover.webp", { width: 1440, height: 900 });
    const s = await site(env, { coverId: cover.id });
    const mockup = await image(env, "/listings/sufra/sufra-website-cover-mockup.webp", { width: 1920, height: 1080 });
    await env.admin.mutation(api.listings.applyMockup, { id: s.id, target: cover.id, composite: mockup.id, mockup: COVER_SCENE });

    const got = (await env.admin.query(api.social.site, { listingId: s.id }))!;
    expect(got.images).toEqual([{ url: mockup.url, role: "cover", width: 1920, height: 1080, sourceUrl: cover.url }]);
    expect(got.video).toBeNull();
    expect(got.awards).toEqual([]);
  });

  it("takes an older cover kept in Convex storage (size unknown), and leaves out a video that failed its check", async () => {
    const env = await setup();
    const coverId = await env.t.run((ctx) => ctx.storage.store(new Blob(["img"], { type: "image/jpeg" })));
    const key = "listings/old/old-website-preview-0123456789.mp4";
    const videoId = await env.t.run((ctx) =>
      ctx.db.insert("media", { store: "r2", fileId: key, url: `${R2}/${key}`, filePath: `/${key}`, kind: "video", contentType: "video/mp4", size: 1000, createdAt: Date.now() }),
    );
    const s = await site(env, { coverId, videoId });
    await env.t.run((ctx) => ctx.db.patch(videoId, { invalid: true }));
    const got = (await env.admin.query(api.social.site, { listingId: s.id }))!;
    expect(got.images).toEqual([{ url: expect.stringMatching(/^https?:\/\//), role: "cover", width: null, height: null, sourceUrl: null }]);
    expect(got.video).toBeNull();
  });

  it("is null for a listing that is gone, and for admins only", async () => {
    const env = await setup();
    const s = await site(env);
    await expect(env.member.query(api.social.site, { listingId: s.id })).rejects.toThrow(/admin/);
    await expect(env.t.query(api.social.site, { listingId: s.id })).rejects.toThrow(/Unauthenticated/);
    await env.t.run((ctx) => ctx.db.delete(s.id));
    expect(await env.admin.query(api.social.site, { listingId: s.id })).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Post pictures: the signed upload, the mockup recipe, Recent
// ─────────────────────────────────────────────────────────────────────────────

let files = 0;
/** What the browser sends media.registerSocial after an upload to /social/graphics. */
function socialFile(extra: Partial<{ width: number; height: number; size: number; contentType: string }> = {}) {
  files += 1;
  const name = `shemoqmedi-post-floema_${files}.jpg`;
  return { url: `${IK}/social/graphics/${name}`, fileId: `file_social_${files}`, filePath: `/social/graphics/${name}`, size: 300_000, width: 1440, height: 1800, contentType: "image/jpeg", ...extra };
}

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

describe("media.socialUploadAuth", () => {
  it("signs a JPEG or PNG upload into /social/graphics under a name the server chose, for admins only", async () => {
    const env = await setup();
    const req = { name: "Floema ../../evil", contentType: "image/jpeg" as const };
    await expect(env.t.action(api.media.socialUploadAuth, req)).rejects.toThrow(/Unauthenticated/);
    await expect(env.member.action(api.media.socialUploadAuth, req)).rejects.toThrow(/admin/);

    const auth = await env.admin.action(api.media.socialUploadAuth, req);
    expect(auth.uploadUrl).toBe(UPLOAD_V2_URL);
    expect(auth.params).toEqual({
      fileName: "shemoqmedi-post-floema-evil.jpg",
      folder: "/social/graphics",
      useUniqueFileName: "true",
      overwriteFile: "false",
      tags: "social,upload",
      checks: '"file.size" <= "5mb" AND "file.mime" IN ["image/jpeg", "image/png"]',
    });
    // The fields are inside the signed token: ImageKit refuses an upload that changes any of them.
    expect(decode(auth.token.split(".")[1])).toMatchObject(auth.params);
    // The folder registerSocial accepts.
    expect(`${auth.params.folder}/`).toBe(SOCIAL_FOLDER);

    const png = await env.admin.action(api.media.socialUploadAuth, { name: "  ", contentType: "image/png" });
    expect(png.params.fileName).toBe("shemoqmedi-post-post.png");
    // Only JPEG and PNG are signed at all.
    await expect(env.admin.action(api.media.socialUploadAuth, { name: "a", contentType: "image/webp" as "image/png" })).rejects.toThrow(/Validator error/);
  });
});

describe("media.registerSocial", () => {
  it("registers only JPEG or PNG files of our post pictures folder, within the size limits, once", async () => {
    const env = await setup();
    const file = socialFile();
    await expect(env.member.mutation(api.media.registerSocial, file)).rejects.toThrow(/admin/);
    await expect(env.t.mutation(api.media.registerSocial, file)).rejects.toThrow(/Unauthenticated/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, url: `${IK}/listings/x/a.jpg`, filePath: "/listings/x/a.jpg" })).rejects.toThrow(/not in the post pictures folder/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, url: `https://ik.imagekit.io/someone-else${file.filePath}` })).rejects.toThrow(/not in the post pictures folder/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, fileId: "no" })).rejects.toThrow(/Invalid upload/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, contentType: "image/webp" })).rejects.toThrow(/JPEG or PNG/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, size: 5 * MB + 1 })).rejects.toThrow(/5 MB or less/);
    // Width and height have their own limits (a full-page screenshot is tall).
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, width: SOCIAL_MAX_WIDTH + 1 })).rejects.toThrow(/Invalid image size/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, height: SOCIAL_MAX_HEIGHT + 1 })).rejects.toThrow(/Invalid image size/);
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, width: 0 })).rejects.toThrow(/Invalid image size/);
    expect([SOCIAL_MAX_WIDTH, SOCIAL_MAX_HEIGHT]).toEqual([4096, 8192]);
    // The old design recipe is not an argument any more.
    await expect(env.admin.mutation(api.media.registerSocial, { ...file, design: { kind: "graphic" } } as typeof file)).rejects.toThrow(/Validator error[^]*design/);
    expect(await env.t.run((ctx) => ctx.db.query("media").collect())).toEqual([]);

    const tall = socialFile({ width: SOCIAL_MAX_WIDTH, height: SOCIAL_MAX_HEIGHT, contentType: "image/png" });
    const tallId = await env.admin.mutation(api.media.registerSocial, tall);
    expect(await mediaRowOf(env, tallId)).toMatchObject({ kind: "image", contentType: "image/png", width: 4096, height: 8192 });

    const id = await env.admin.mutation(api.media.registerSocial, file);
    expect(await env.admin.mutation(api.media.registerSocial, file)).toBe(id);
    const row = (await mediaRowOf(env, id))!;
    expect(row).toMatchObject({ kind: "image", url: file.url, fileId: file.fileId, filePath: file.filePath, width: 1440, height: 1800, uploadedBy: env.adminId });
    expect(row.mockupOf).toBeUndefined();
    expect(row.mockup).toBeUndefined();
    expect(await env.t.run((ctx) => ctx.db.query("media").collect())).toHaveLength(2);
  });

  it("keeps a mockup's recipe when we hold its source, and social.get gives it back in mediaDetails", async () => {
    const env = await setup();
    const shot = await image(env, "/listings/floema/floema-website-cover.webp", { width: 1440, height: 3200 });
    const file = socialFile();
    const id = await env.admin.mutation(api.media.registerSocial, { ...file, source: shot.url, mockup: SCENE });
    expect(await mediaRowOf(env, id)).toMatchObject({ mockupOf: shot.id, mockup: SCENE });

    // A mockup of a picture uploaded in the Studio keeps its recipe too.
    const upload = socialFile({ width: 2000, height: 1500 });
    const uploadId = await env.admin.mutation(api.media.registerSocial, upload);
    const second = socialFile();
    const secondId = await env.admin.mutation(api.media.registerSocial, { ...second, source: upload.url, mockup: { ...SCENE, format: "square" } });
    expect((await mediaRowOf(env, secondId))!.mockupOf).toBe(uploadId);

    const post = await env.admin.mutation(api.social.create, {
      kind: "custom",
      media: [
        { kind: "image", url: file.url, role: "mockup" },
        { kind: "image", url: shot.url, role: "screenshot" },
        { kind: "image", url: second.url, role: "mockup" },
      ],
    });
    const { mediaDetails } = await env.admin.query(api.social.get, { id: post.id });
    expect(mediaDetails).toEqual([
      { url: file.url, mediaId: id, kind: "image", width: 1440, height: 1800, durationSec: null, mockup: { sourceUrl: shot.url, settings: SCENE } },
      { url: shot.url, mediaId: shot.id, kind: "image", width: 1440, height: 3200, durationSec: null, mockup: null },
      { url: second.url, mediaId: secondId, kind: "image", width: 1440, height: 1800, durationSec: null, mockup: { sourceUrl: upload.url, settings: { ...SCENE, format: "square" } } },
    ]);

    // The source is gone later (its listing was removed): the settings stay, the screenshot is unknown.
    await env.t.run((ctx) => ctx.db.delete(shot.id));
    const after = await env.admin.query(api.social.get, { id: post.id });
    expect(after.mediaDetails[0].mockup).toEqual({ sourceUrl: null, settings: SCENE });
  });

  it("stores a mockup of a source we don't hold like any other picture", async () => {
    const env = await setup();
    const video = "listings/floema/floema-website-preview-0123456789.mp4";
    await env.t.run((ctx) =>
      ctx.db.insert("media", { store: "r2", fileId: video, url: `${R2}/${video}`, filePath: `/${video}`, kind: "video", contentType: "video/mp4", size: 1000, createdAt: Date.now() }),
    );
    const failed = await image(env, "/listings/floema/floema-website-failed.webp", { invalid: true });
    const shot = await image(env, "/listings/floema/floema-website-cover.webp");
    const cases: Record<string, object> = {
      "an outside image": { source: "https://elsewhere.example/shot.png", mockup: SCENE },
      "a video": { source: `${R2}/${video}`, mockup: SCENE },
      "a file that failed its upload check": { source: failed.url, mockup: SCENE },
      "a source without settings": { source: shot.url },
      "settings without a source": { mockup: SCENE },
    };
    for (const [what, recipe] of Object.entries(cases)) {
      const file = socialFile();
      const id = await env.admin.mutation(api.media.registerSocial, { ...file, ...recipe });
      const row = (await mediaRowOf(env, id))!;
      expect(row.mockupOf, what).toBeUndefined();
      expect(row.mockup, what).toBeUndefined();
      const post = await env.admin.mutation(api.social.create, { kind: "custom", media: [{ kind: "image", url: file.url, role: "graphic" }] });
      expect((await env.admin.query(api.social.get, { id: post.id })).mediaDetails[0], what).toMatchObject({ mediaId: id, width: 1440, height: 1800, mockup: null });
    }
  });

  it("a URL held more than once is read from its valid row, the one with a recipe first", async () => {
    const env = await setup();
    const shot = await image(env, "/listings/floema/floema-website-cover.webp");
    const url = `${IK}/social/graphics/twice.jpg`;
    const row = (fileId: string, extra: { width: number; height: number; invalid?: boolean; mockupOf?: Id<"media">; mockup?: typeof SCENE }) =>
      env.t.run((ctx) => ctx.db.insert("media", { fileId, url, filePath: "/social/graphics/twice.jpg", kind: "image", contentType: "image/jpeg", size: 1000, createdAt: Date.now(), ...extra }));
    await row("twice-failed", { width: 1, height: 1, invalid: true });
    const plain = await row("twice-plain", { width: 1080, height: 1350 });
    const made = await row("twice-mockup", { width: 1440, height: 1800, mockupOf: shot.id, mockup: SCENE });
    const post = await env.admin.mutation(api.social.create, { kind: "custom", media: [{ kind: "image", url }] });
    const details = async () => (await env.admin.query(api.social.get, { id: post.id })).mediaDetails[0];
    expect(await details()).toMatchObject({ mediaId: made, width: 1440, height: 1800, mockup: { sourceUrl: shot.url, settings: SCENE } });
    await env.t.run((ctx) => ctx.db.delete(made));
    expect(await details()).toMatchObject({ mediaId: plain, width: 1080, height: 1350, mockup: null });
    // Only the row that failed its check is left: nothing is known about the file, and it can't be saved to a post again.
    await env.t.run((ctx) => ctx.db.delete(plain));
    expect(await details()).toEqual({ url, mediaId: null, kind: null, width: null, height: null, durationSec: null, mockup: null });
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "image", url }] })).rejects.toThrow(/failed the upload check/);
  });

  it("is checked against ImageKit afterwards: kept in /social/graphics, flagged and deleted anywhere else", async () => {
    const env = await setup();
    const good = socialFile();
    const moved = socialFile();
    const missing = socialFile();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url.pathname}`);
        expect(url.host).toBe("api.imagekit.io");
        expect(new Headers(init?.headers).get("authorization")).toBe(`Basic ${btoa("private_test:")}`);
        if (method === "DELETE") return new Response(null, { status: 204 });
        if (url.pathname.includes(good.fileId)) return json({ size: 300_000, mime: "image/jpeg", filePath: good.filePath });
        if (url.pathname.includes(moved.fileId)) return json({ size: 300_000, mime: "image/jpeg", filePath: "/listings/someone/else.jpg" });
        return json({ message: "not found" }, 404);
      }),
    );
    const goodId = await env.admin.mutation(api.media.registerSocial, good);
    const movedId = await env.admin.mutation(api.media.registerSocial, moved);
    const missingId = await env.admin.mutation(api.media.registerSocial, missing);
    await drain(env);
    expect((await mediaRowOf(env, goodId))!.invalid).toBeUndefined();
    expect((await mediaRowOf(env, movedId))!.invalid).toBe(true);
    expect((await mediaRowOf(env, missingId))!.invalid).toBe(true);
    // Only the file that exists in the wrong place is deleted from ImageKit.
    expect(calls.filter((c) => c.startsWith("DELETE"))).toEqual([`DELETE /v1/files/${moved.fileId}`]);
  });
});

describe("media.recentSocial", () => {
  it("lists Studio pictures newest first, says which are mockups, and leaves out a mockup's source", async () => {
    const env = await setup();
    const shot = await image(env, "/listings/floema/floema-website-cover.webp", { width: 1440, height: 3200 });
    tick();
    const upload = socialFile({ width: 2000, height: 1500 });
    const uploadId = await env.admin.mutation(api.media.registerSocial, upload);
    tick();
    const plain = socialFile({ width: 1080, height: 1350 });
    const plainId = await env.admin.mutation(api.media.registerSocial, plain);
    tick();
    // An older carousel slide and an older render that still carries its design recipe (nothing reads it).
    const slide = await image(env, "/social/carousels/floema-x1/2.jpg", { width: 1080, height: 1350, contentType: "image/jpeg" });
    tick();
    const legacyId = await env.t.run((ctx) =>
      ctx.db.insert("media", {
        fileId: "ik-legacy-render",
        url: `${IK}/social/graphics/shemoqmedi-award-old.jpg`,
        filePath: "/social/graphics/shemoqmedi-award-old.jpg",
        kind: "image",
        contentType: "image/jpeg",
        size: 150_000,
        width: 1080,
        height: 1080,
        design: { kind: "graphic", template: "award", palette: "egypt" },
        createdAt: Date.now(),
      }),
    );
    tick();
    // Never listed: a file that failed its check, a post video, a listing screenshot.
    await image(env, "/social/graphics/shemoqmedi-post-bad.jpg", { invalid: true, contentType: "image/jpeg" });
    const videoKey = "social/uploads/floema-video-0123456789.mp4";
    await env.admin.mutation(api.media.registerSocialVideo, { key: videoKey, size: 2_000_000, width: 1080, height: 1920, durationSec: 20 });
    tick();
    const fromShot = socialFile();
    const fromShotId = await env.admin.mutation(api.media.registerSocial, { ...fromShot, source: shot.url, mockup: SCENE });
    tick();
    const fromUpload = socialFile({ width: 1440, height: 1440 });
    const fromUploadId = await env.admin.mutation(api.media.registerSocial, { ...fromUpload, source: upload.url, mockup: { ...SCENE, format: "square" } });

    await expect(env.member.query(api.media.recentSocial, {})).rejects.toThrow(/admin/);
    await expect(env.t.query(api.media.recentSocial, {})).rejects.toThrow(/Unauthenticated/);

    const all = await env.admin.query(api.media.recentSocial, {});
    // The upload a mockup was made from is not offered beside its mockup; the listing screenshot never is.
    expect(all.map((m) => m.id)).toEqual([fromUploadId, fromShotId, legacyId, slide.id, plainId]);
    expect(all.map((m) => m.id)).not.toContain(uploadId);
    expect(all[0]).toEqual({
      id: fromUploadId,
      kind: "image",
      role: "graphic",
      url: fromUpload.url,
      folder: "/social/graphics",
      contentType: "image/jpeg",
      size: 300_000,
      width: 1440,
      height: 1440,
      createdAt: (await mediaRowOf(env, fromUploadId))!.createdAt,
      mockup: { sourceUrl: upload.url, settings: { ...SCENE, format: "square" } },
    });
    expect(all[1].mockup).toEqual({ sourceUrl: shot.url, settings: SCENE });
    expect(all[2]).toMatchObject({ role: "graphic", mockup: null });
    expect(all[2]).not.toHaveProperty("design");
    expect(all[3]).toMatchObject({ role: "carousel", folder: "/social/carousels/floema-x1", mockup: null });
    expect(all[4]).toMatchObject({ url: plain.url, width: 1080, height: 1350, mockup: null });
    expect(all.every((m) => m.kind === "image" && (m.role === "graphic" || m.role === "carousel"))).toBe(true);

    // Limit: 1 to 100, whole numbers.
    expect((await env.admin.query(api.media.recentSocial, { limit: 2 })).map((m) => m.id)).toEqual([fromUploadId, fromShotId]);
    expect(await env.admin.query(api.media.recentSocial, { limit: 2.9 })).toHaveLength(2);
    expect(await env.admin.query(api.media.recentSocial, { limit: 0 })).toHaveLength(1);
    expect(await env.admin.query(api.media.recentSocial, { limit: 500 })).toHaveLength(5);

    // Once the mockup is gone, the upload it was made from shows again.
    await env.t.run((ctx) => ctx.db.delete(fromUploadId));
    expect((await env.admin.query(api.media.recentSocial, {})).map((m) => m.id)).toEqual([fromShotId, legacyId, slide.id, plainId, uploadId]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Post videos on R2
// ─────────────────────────────────────────────────────────────────────────────

/** R2's S3 API for the bucket: HEAD and DELETE of the objects in `stored`. */
function fakeR2(stored: Map<string, { size: number; type: string }>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      const url = new URL(req.url);
      if (url.host !== "acct123.r2.cloudflarestorage.com") return new Response(`unexpected ${req.method} ${url}`, { status: 599 });
      const key = decodeURIComponent(url.pathname.replace("/shemoqmedi-media/", ""));
      calls.push(`${req.method} ${key}`);
      const file = stored.get(key);
      if (req.method === "HEAD") {
        return file ? new Response(null, { headers: { "content-length": String(file.size), "content-type": file.type } }) : new Response(null, { status: 404 });
      }
      if (req.method === "DELETE") {
        stored.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 405 });
    }),
  );
  return calls;
}

describe("post videos on R2", () => {
  it("socialVideoUploadUrl signs one MP4 upload of 100 MB or less to a key the server chose, for admins only", async () => {
    const env = await setup();
    const req = { name: "Paper Weather", size: 3_000_000 };
    await expect(env.t.action(api.media.socialVideoUploadUrl, req)).rejects.toThrow(/Unauthenticated/);
    await expect(env.member.action(api.media.socialVideoUploadUrl, req)).rejects.toThrow(/admin/);
    await expect(env.admin.action(api.media.socialVideoUploadUrl, { ...req, size: SOCIAL_VIDEO_MAX_BYTES + 1 })).rejects.toThrow(/MP4 of 100 MB or less/);
    await expect(env.admin.action(api.media.socialVideoUploadUrl, { ...req, size: 0 })).rejects.toThrow(/MP4 of 100 MB or less/);
    expect(SOCIAL_VIDEO_MAX_BYTES).toBe(100 * MB);

    const { uploadUrl, key } = await env.admin.action(api.media.socialVideoUploadUrl, req);
    expect(key).toMatch(/^social\/uploads\/paper-weather-video-[a-f0-9]{10}\.mp4$/);
    expect(R2_SOCIAL_KEY.test(key)).toBe(true);
    const url = new URL(uploadUrl);
    expect(url.origin).toBe("https://acct123.r2.cloudflarestorage.com");
    expect(url.pathname).toBe(`/shemoqmedi-media/${key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    // The type and the size are part of the signature: the URL takes that file only.
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);

    // A second upload never replaces the first; a name with nothing usable still makes a key; the largest file is taken.
    expect((await env.admin.action(api.media.socialVideoUploadUrl, req)).key).not.toBe(key);
    expect((await env.admin.action(api.media.socialVideoUploadUrl, { name: "!!!", size: SOCIAL_VIDEO_MAX_BYTES })).key).toMatch(/^social\/uploads\/video-video-[a-f0-9]{10}\.mp4$/);
    const long = await env.admin.action(api.media.socialVideoUploadUrl, { name: "long name ".repeat(20), size: 10 });
    expect(R2_SOCIAL_KEY.test(long.key)).toBe(true);

    vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
    await expect(env.admin.action(api.media.socialVideoUploadUrl, req)).rejects.toThrow(/not configured on this Convex deployment \(R2\)/);
  });

  it("registerSocialVideo records only our own post video keys, once, with the video's size and length", async () => {
    const env = await setup();
    const key = "social/uploads/paper-weather-video-0123456789.mp4";
    const file = { key, size: 2_000_000, width: 1080, height: 1920, durationSec: 24.437 };
    await expect(env.member.mutation(api.media.registerSocialVideo, file)).rejects.toThrow(/admin/);
    await expect(env.t.mutation(api.media.registerSocialVideo, file)).rejects.toThrow(/Unauthenticated/);
    for (const bad of [
      "listings/paper-weather/paper-weather-website-preview-0123456789.mp4", // a listing's preview video
      "social/paper-weather/paper-weather-reel-0123456789.mp4", // another social folder
      "social/uploads/narration-0123456789.mp3",
      "social/uploads/../uploads/x.mp4",
      "social/uploads/Upper-video-0123456789.mp4",
      "social/uploads/a/b-video-0123456789.mp4",
      `https://evil.example/${key}`,
    ]) {
      await expect(env.admin.mutation(api.media.registerSocialVideo, { ...file, key: bad }), bad).rejects.toThrow(/not a post video upload/);
    }
    await expect(env.admin.mutation(api.media.registerSocialVideo, { ...file, size: SOCIAL_VIDEO_MAX_BYTES + 1 })).rejects.toThrow(/MP4 of 100 MB or less/);
    await expect(env.admin.mutation(api.media.registerSocialVideo, { ...file, size: 0 })).rejects.toThrow(/MP4 of 100 MB or less/);
    expect(await env.t.run((ctx) => ctx.db.query("media").collect())).toEqual([]);

    const { mediaId, url } = await env.admin.mutation(api.media.registerSocialVideo, file);
    expect(url).toBe(`${R2}/${key}`);
    expect(await env.admin.mutation(api.media.registerSocialVideo, file)).toEqual({ mediaId, url });
    expect(await mediaRowOf(env, mediaId)).toMatchObject({
      store: "r2",
      fileId: key,
      url,
      filePath: `/${key}`,
      kind: "video",
      contentType: "video/mp4",
      size: 2_000_000,
      width: 1080,
      height: 1920,
      durationSec: 24.44,
      uploadedBy: env.adminId,
    });
    expect(await env.t.run((ctx) => ctx.db.query("media").collect())).toHaveLength(1);

    // The post takes it as a video, and the editor reads its size and length back.
    const post = await env.admin.mutation(api.social.create, { kind: "custom", media: [{ kind: "video", url, role: "video" }] });
    expect((await env.admin.query(api.social.get, { id: post.id })).mediaDetails).toEqual([{ url, mediaId, kind: "video", width: 1080, height: 1920, durationSec: 24.44, mockup: null }]);
    // A post video is not a listing's preview video.
    await expect(env.admin.mutation(api.media.registerVideo, { key, contentType: "video/mp4", size: 10 })).rejects.toThrow(/did not come from this site/);

    vi.stubEnv("R2_PUBLIC_URL", "");
    await expect(env.admin.mutation(api.media.registerSocialVideo, { ...file, key: "social/uploads/other-video-0123456789.mp4" })).rejects.toThrow(/not configured on this Convex deployment \(R2\)/);
  });

  it("verifySocialVideo keeps a real MP4 and flags anything else (deleting it from R2 when it is there)", async () => {
    const env = await setup();
    const key = (name: string) => `social/uploads/${name}-video-0123456789.mp4`;
    const stored = new Map([
      [key("good"), { size: 2_000_000, type: "video/mp4" }],
      [key("html"), { size: 900, type: "text/html" }],
      [key("huge"), { size: SOCIAL_VIDEO_MAX_BYTES + 1, type: "video/mp4" }],
    ]);
    const calls = fakeR2(stored);
    const ids: Record<string, Id<"media">> = {};
    for (const name of ["good", "html", "huge", "missing"]) {
      ids[name] = (await env.admin.mutation(api.media.registerSocialVideo, { key: key(name), size: 2_000_000 })).mediaId;
    }
    // Registering schedules the check.
    await drain(env);
    expect((await mediaRowOf(env, ids.good))!.invalid).toBeUndefined();
    for (const name of ["html", "huge", "missing"]) expect((await mediaRowOf(env, ids[name]))!.invalid, name).toBe(true);
    expect(calls.filter((c) => c.startsWith("DELETE")).sort()).toEqual([`DELETE ${key("html")}`, `DELETE ${key("huge")}`]);
    expect([...stored.keys()]).toEqual([key("good")]);

    // A flagged video can't be put in a post.
    const post = await env.admin.mutation(api.social.create, { kind: "custom" });
    await expect(env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "video", url: `${R2}/${key("html")}` }] })).rejects.toThrow(/failed the upload check/);
    expect((await env.admin.mutation(api.social.update, { id: post.id, media: [{ kind: "video", url: `${R2}/${key("good")}` }] })).media).toHaveLength(1);
  });

  it("R2 keys: listing videos and social files only, kept apart", () => {
    for (const key of ["listings/paper-weather/paper-weather-website-preview-0123456789.mp4", "listings/a/a.webm", "social/uploads/paper-weather-video-0123456789.mp4", "social/paper-weather/paper-weather-reel-0123456789.mp4"]) {
      expect(R2_KEY.test(key), key).toBe(true);
    }
    for (const key of ["social/a/a.webm", "social/a/a.mov", "listings/a/a.mp3", "social/../a/a.mp4", "social/A/a.mp4", "social/a/b/c.mp4", "social/a.mp4", "other/a/a.mp4", "xsocial/a/a.mp4", "social/a/a.mp4x", "listings/a/a.mp4\nsocial/a/a.mp4"]) {
      expect(R2_KEY.test(key), key).toBe(false);
    }
    expect(R2_LISTING_KEY.test("social/uploads/a-video-0123456789.mp4")).toBe(false);
    expect(R2_SOCIAL_KEY.test("listings/a/a.mp4")).toBe(false);
  });
  it("a video put in a scene keeps the video it came from when we hold it, and social.get says so", async () => {
    const env = await setup();
    const source = await env.admin.mutation(api.media.registerSocialVideo, { key: "social/uploads/paper-video-0000000001.mp4", size: 3_000_000, width: 1920, height: 1080, durationSec: 12 });
    const made = await env.admin.mutation(api.media.registerSocialVideo, {
      key: "social/uploads/paper-video-0000000002.mp4",
      size: 4_000_000,
      width: 1080,
      height: 1350,
      durationSec: 12,
      source: source.url,
      mockup: SCENE,
    });
    expect(await mediaRowOf(env, made.mediaId)).toMatchObject({ mockupOf: source.mediaId, mockup: SCENE, kind: "video" });
    const post = await env.admin.mutation(api.social.create, { kind: "custom", media: [{ kind: "video", url: made.url, role: "mockup" }] });
    const got = await env.admin.query(api.social.get, { id: post.id });
    expect(got.mediaDetails[0].mockup).toEqual({ sourceUrl: source.url, settings: SCENE });

    // A picture or an outside file can't be a video's source: the video is stored without a recipe.
    const shot = await image(env, "/social/graphics/still.jpg");
    for (const [i, src] of [shot.url, "https://elsewhere.example/v.mp4"].entries()) {
      const plain = await env.admin.mutation(api.media.registerSocialVideo, {
        key: `social/uploads/paper-video-000000001${i}.mp4`,
        size: 1_000_000,
        source: src,
        mockup: SCENE,
      });
      const row = await mediaRowOf(env, plain.mediaId);
      expect(row?.mockupOf).toBeUndefined();
      expect(row?.mockup).toBeUndefined();
    }
  });
});

describe("scene videos: sizes and bitrate", () => {
  it("VIDEO_SIZES match the picture shapes and the networks' video sizes", () => {
    for (const shape of Object.keys(SHAPES) as MockupFormat[]) {
      const v = VIDEO_SIZES[shape];
      expect(v.width % 2 + v.height % 2).toBe(0);
      expect(Math.abs(v.width / v.height - SHAPES[shape].width / SHAPES[shape].height)).toBeLessThan(0.001);
    }
    expect(VIDEO_SIZES.portrait).toEqual({ width: 1080, height: 1350 });
    expect(VIDEO_SIZES.story).toEqual({ width: 1080, height: 1920 });
  });

  it("bitrateFor keeps a video under its size limit and within the bitrate range", () => {
    // Short videos get the highest bitrate; long ones what fits 90% of the limit.
    expect(bitrateFor(10, 100 * MB, 8_000_000, true)).toBe(8_000_000);
    const long = bitrateFor(170, 100 * MB, 8_000_000, true);
    expect(((long + 160_000) * 170) / 8).toBeLessThanOrEqual(100 * MB * 0.9 + 1);
    // A 60 s listing preview under the admin's 40 MB at 5 Mbps at most.
    const preview = bitrateFor(60, 40 * MB, 5_000_000, false);
    expect(preview).toBeLessThanOrEqual(5_000_000);
    expect((preview * 60) / 8).toBeLessThanOrEqual(40 * MB * 0.9 + 1);
    // Never below 0.8 Mbps, never NaN for a zero length.
    expect(bitrateFor(10_000, MB, 8_000_000, true)).toBe(800_000);
    expect(bitrateFor(0, 100 * MB, 8_000_000, false)).toBe(8_000_000);
  });

  it("plainSize keeps the shape, at most 1920 on the longer side, in even numbers", () => {
    expect(plainSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(plainSize(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(plainSize(1281, 721)).toEqual({ width: 1282, height: 722 });
    expect(plainSize(2160, 3841)).toEqual({ width: 1080, height: 1920 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Pure helpers
// ─────────────────────────────────────────────────────────────────────────────

describe("mediaEdit: what the post sheet says about an item", () => {
  const mockup: MockupOf = { sourceUrl: `${IK}/listings/floema/floema-website-cover.webp`, settings: SCENE };
  const img = (extra: Partial<MediaItem> = {}): MediaItem => ({ kind: "image", url: `${IK}/social/graphics/a.jpg`, ...extra });
  const vid = (role?: string): MediaItem => ({ kind: "video", url: `${R2}/social/uploads/a-video-0123456789.mp4`, ...(role ? { role } : {}) });
  const detail = (m: MediaItem, extra: Partial<MediaDetail> = {}): MediaDetail => ({ url: m.url, mediaId: null, kind: m.kind, width: 1440, height: 1800, durationSec: null, mockup: null, ...extra });

  it("itemTitle: a mockup by its recipe, a reel or video by its role, then the role or the URL", () => {
    expect(itemTitle(img({ role: "graphic" }), detail(img(), { mockup }))).toBe("Mockup");
    expect(itemTitle(img({ role: "screenshot" }), detail(img(), { mockup }))).toBe("Mockup");
    expect(itemTitle(img({ role: "mockup" }), undefined)).toBe("Image"); // no recipe known: not called a mockup
    expect(itemTitle(img({ role: "graphic" }), detail(img()))).toBe("Graphic");
    expect(itemTitle(img({ role: "upload" }), undefined)).toBe("Upload");
    expect(itemTitle(img({ role: "hook" }), undefined)).toBe("Hook");
    expect(itemTitle({ kind: "image", url: `${IK}/listings/floema/shot.webp` }, undefined)).toBe("Screenshot");
    expect(itemTitle(img(), undefined)).toBe("Image");
    expect(itemTitle(vid("reel"), undefined)).toBe("Reel");
    expect(itemTitle(vid("voiceover"), undefined)).toBe("Reel");
    expect(itemTitle(vid("video"), undefined)).toBe("Video");
    expect(itemTitle(vid("preview"), undefined)).toBe("Video");
    expect(itemTitle(vid(), undefined)).toBe("Video");
  });

  it("mockupLabel: Edit mockup when the scene is saved, Put in a scene otherwise, for pictures and videos", () => {
    expect(mockupLabel(img(), detail(img(), { mockup }))).toBe("Edit mockup");
    expect(mockupLabel(img(), detail(img()))).toBe("Put in a scene");
    expect(mockupLabel(img(), undefined)).toBe("Put in a scene");
    expect(mockupLabel(vid("video"), detail(vid("video")))).toBe("Put in a scene");
    expect(mockupLabel(vid("video"), detail(vid("video"), { mockup }))).toBe("Edit mockup");
  });

  it("isReelItem, firstVideoIndex and videoChipText: the video chip on a post's card", () => {
    expect(isReelItem(vid("reel"))).toBe(true);
    expect(isReelItem(vid("voiceover"))).toBe(true);
    expect(isReelItem(vid("preview"))).toBe(false);
    expect(isReelItem(vid())).toBe(false);
    expect(isReelItem(img({ role: "reel" }))).toBe(false);

    expect(firstVideoIndex([img(), vid("video"), vid("reel")])).toBe(1);
    expect(firstVideoIndex([vid()])).toBe(0);
    expect(firstVideoIndex([img(), img()])).toBe(-1);
    expect(firstVideoIndex([])).toBe(-1);

    expect(videoChipText(24.4)).toBe("Video · 24 s");
    expect(videoChipText(59.6)).toBe("Video · 60 s");
    expect(videoChipText(null)).toBe("Video");
    expect(videoChipText(0)).toBe("Video");
  });

  it("editResetText: an edit sends the post back to Waiting, and says so when a schedule goes with it", () => {
    expect(editResetText("scheduled")).toBe("This post goes back to Waiting and its schedule is cancelled. You approve it again after.");
    for (const status of ["approved", "failed"]) expect(editResetText(status)).toBe("This post goes back to Waiting. You approve it again after.");
  });

  it("fitSide: at most 4096 px wide and 8192 px tall, so a full-page screenshot stays sharp", () => {
    expect([UPLOAD_MAX_SIDE, UPLOAD_MAX_HEIGHT]).toEqual([SOCIAL_MAX_WIDTH, SOCIAL_MAX_HEIGHT]);
    // A tall page within the limits is left alone.
    expect(fitSide(1440, 7800)).toEqual({ width: 1440, height: 7800, scaled: false });
    expect(fitSide(4096, 8192)).toEqual({ width: 4096, height: 8192, scaled: false });
    // Too tall: the height decides, the shape is kept.
    expect(fitSide(1440, 12000)).toEqual({ width: 983, height: 8192, scaled: true });
    // Too wide: the width decides.
    expect(fitSide(6000, 3000)).toEqual({ width: 4096, height: 2048, scaled: true });
    // Both: the tighter of the two.
    expect(fitSide(8192, 32768)).toEqual({ width: 2048, height: 8192, scaled: true });
    // Other limits can be given, and nothing shrinks below a pixel.
    expect(fitSide(4000, 2000, 1000, 1000)).toEqual({ width: 1000, height: 500, scaled: true });
    expect(fitSide(1, 100_000)).toEqual({ width: 1, height: 8192, scaled: true });
    // Whatever comes out is a size media.registerSocial takes.
    for (const [w, h] of [[1440, 12000], [6000, 3000], [8192, 32768], [20000, 20000], [5000, 100]]) {
      const out = fitSide(w, h);
      expect(out.width, `${w}x${h}`).toBeLessThanOrEqual(SOCIAL_MAX_WIDTH);
      expect(out.height, `${w}x${h}`).toBeLessThanOrEqual(SOCIAL_MAX_HEIGHT);
    }
  });

  it("uploadAsIs: a JPEG or PNG within 5 MB, 4096 px wide and 8192 px tall goes up untouched", () => {
    const jpeg = { type: "image/jpeg", size: 2 * MB };
    expect(uploadAsIs(jpeg, 1440, 7800)).toBe(true);
    expect(uploadAsIs(jpeg, UPLOAD_MAX_SIDE, UPLOAD_MAX_HEIGHT)).toBe(true);
    expect(uploadAsIs({ type: "image/png", size: UPLOAD_MAX_BYTES }, 1080, 1350)).toBe(true);
    // Width and height are checked separately: a tall image may not be as wide as it is tall.
    expect(uploadAsIs(jpeg, UPLOAD_MAX_SIDE + 1, 1000)).toBe(false);
    expect(uploadAsIs(jpeg, 7800, 1440)).toBe(false);
    expect(uploadAsIs(jpeg, 1440, UPLOAD_MAX_HEIGHT + 1)).toBe(false);
    expect(uploadAsIs({ type: "image/png", size: UPLOAD_MAX_BYTES + 1 }, 1080, 1350)).toBe(false);
    for (const type of ["image/webp", "image/heic", "image/gif"]) expect(uploadAsIs({ type, size: 1000 }, 1080, 1350), type).toBe(false);
  });
});

describe("postImage: shapes and the award badge", () => {
  it("SHAPES: each picture is drawn at its stated ratio, in a size the networks and the server take", () => {
    const formats = Object.keys(SHAPES).sort() as MockupFormat[];
    // The same shapes the server stores on a mockup (convex/lib/mockup.ts vMockupFormat).
    expect(formats).toEqual(vMockupFormat.members.map((m) => m.value).sort());
    for (const format of formats) {
      const { ratio, width, height, label, hint, where } = SHAPES[format];
      const [a, b] = ratio.split(":").map(Number);
      expect(width / height, format).toBeCloseTo(a / b, 10);
      expect(width, format).toBeLessThanOrEqual(SOCIAL_MAX_WIDTH);
      expect(height, format).toBeLessThanOrEqual(SOCIAL_MAX_HEIGHT);
      expect(label && hint && where, format).toBeTruthy();
    }
    expect(Object.fromEntries(formats.map((f) => [f, SHAPES[f].ratio]))).toEqual({ portrait: "4:5", square: "1:1", story: "9:16", vertical: "9:16", wide: "16:9" });
    expect([SHAPES.portrait.width, SHAPES.portrait.height]).toEqual([1440, 1800]);
    expect([SHAPES.wide.width, SHAPES.wide.height]).toEqual([1920, 1080]);

    // A feed post: every shape but Vertical is inside Instagram's 4:5 to 1.91:1 (nothing is padded);
    // Vertical is 9:16 for Reels, TikTok, Shorts and downloads (Instagram pads such a picture to 4:5).
    expect(FEED_SHAPES).toEqual(["portrait", "square", "vertical", "wide"]);
    expect(SHAPES.vertical.width / SHAPES.vertical.height).toBe(STORY_RATIO);
    for (const format of FEED_SHAPES.filter((f) => f !== "vertical")) {
      const r = SHAPES[format].width / SHAPES[format].height;
      expect(r, format).toBeGreaterThanOrEqual(IG_MIN_RATIO);
      expect(r, format).toBeLessThanOrEqual(IG_MAX_RATIO);
      expect(isStoryShape(SHAPES[format].width, SHAPES[format].height), format).toBe(false);
    }
    expect(SHAPES.story.width / SHAPES.story.height).toBe(STORY_RATIO);
    expect(isStoryShape(SHAPES.story.width, SHAPES.story.height)).toBe(true);
  });

  it("badgeBox: the badge sits in its corner, a margin of 4.5% of the shorter side from the edges", () => {
    // Portrait 1440 x 1800: margin 65; a seal (1:1) at 24% of the width is 346 px.
    const at = (corner: "tl" | "tr" | "bl" | "br") => badgeBox(1440, 1800, { corner, size: 0.24 }, 1);
    expect(at("tl")).toEqual({ x: 65, y: 65, w: 346, h: 346 });
    expect(at("tr")).toEqual({ x: 1440 - 65 - 346, y: 65, w: 346, h: 346 });
    expect(at("bl")).toEqual({ x: 65, y: 1800 - 65 - 346, w: 346, h: 346 });
    expect(at("br")).toEqual({ x: 1440 - 65 - 346, y: 1800 - 65 - 346, w: 346, h: 346 });
    // The art's own shape decides the height: a tag three times as wide as it is tall.
    expect(badgeBox(1440, 1800, { corner: "bl", size: 0.24 }, 3)).toEqual({ x: 65, y: 1800 - 65 - 115, w: 346, h: 115 });
    // On a wide picture the margin follows the height (the shorter side).
    expect(badgeBox(1920, 1080, { corner: "tl", size: 0.2 }, 1)).toEqual({ x: 49, y: 49, w: 384, h: 384 });
    // The middle of the left or right edge: centred top to bottom, the margin kept from the side.
    expect(badgeBox(1440, 1800, { corner: "ml", size: 0.24 }, 1)).toEqual({ x: 65, y: 727, w: 346, h: 346 });
    expect(badgeBox(1440, 1800, { corner: "mr", size: 0.24 }, 1)).toEqual({ x: 1440 - 65 - 346, y: 727, w: 346, h: 346 });
  });

  it("badgeBox: the spine is a tab, flush against the edges in every place", () => {
    // 1440 x 1800 at 12%: 173 wide; the art is 180 x 600, so 577 tall.
    const at = (corner: "tl" | "tr" | "bl" | "br" | "ml" | "mr") => badgeBox(1440, 1800, { corner, size: 0.12, shape: "spine" }, 180 / 600);
    expect(at("tl")).toEqual({ x: 0, y: 0, w: 173, h: 577 });
    expect(at("tr")).toEqual({ x: 1440 - 173, y: 0, w: 173, h: 577 });
    expect(at("bl")).toEqual({ x: 0, y: 1800 - 577, w: 173, h: 577 });
    expect(at("br")).toEqual({ x: 1440 - 173, y: 1800 - 577, w: 173, h: 577 });
    expect(at("ml")).toEqual({ x: 0, y: Math.round((1800 - 577) / 2), w: 173, h: 577 });
    expect(at("mr")).toEqual({ x: 1440 - 173, y: Math.round((1800 - 577) / 2), w: 173, h: 577 });
    // Too tall for a wide picture: it fills the height, edge to edge.
    expect(badgeBox(1920, 1080, { corner: "mr", size: 0.6, shape: "spine" }, 180 / 600)).toEqual({ x: 1920 - 324, y: 0, w: 324, h: 1080 });
  });

  it("badgeBox: sizes are clamped, and the badge never leaves the picture", () => {
    expect([BADGE_SIZE_MIN, BADGE_SIZE_MAX]).toEqual([0.1, 0.6]);
    // Too small and too large sizes are brought to the limits.
    expect(badgeBox(1440, 1800, { corner: "tl", size: 0.01 }, 1).w).toBe(144);
    expect(badgeBox(1440, 1800, { corner: "tl", size: 0 }, 1).w).toBe(144);
    expect(badgeBox(1440, 1800, { corner: "tl", size: 5 }, 1).w).toBe(864);
    expect(badgeBox(1440, 1800, { corner: "tl", size: BADGE_SIZE_MAX }, 1).w).toBe(864);
    // The narrow spine goes smaller (4% of the width); the seal and the tag stop at 10%.
    expect([SPINE_SIZE_MIN, badgeSizeMin("spine"), badgeSizeMin("seal"), badgeSizeMin("tag"), badgeSizeMin()]).toEqual([0.04, 0.04, 0.1, 0.1, 0.1]);
    expect(badgeBox(1440, 1800, { corner: "br", size: 0.04, shape: "spine" }, 0.3).w).toBe(58);
    expect(badgeBox(1440, 1800, { corner: "br", size: 0.01, shape: "spine" }, 0.3).w).toBe(58);
    expect(badgeBox(1440, 1800, { corner: "br", size: 0.04, shape: "seal" }, 1).w).toBe(144);
    // A tall badge on a wide picture: the height is what runs out, and the width follows the art.
    expect(badgeBox(1920, 1080, { corner: "br", size: 0.6 }, 0.5)).toEqual({ x: 1920 - 49 - 491, y: 49, w: 491, h: 982 });

    for (const format of Object.keys(SHAPES) as MockupFormat[]) {
      const { width, height } = SHAPES[format];
      for (const corner of ["tl", "tr", "bl", "br", "ml", "mr"] as const) {
        for (const size of [0, 0.1, 0.24, 0.45, 0.6, 2]) {
          for (const [aspect, shape] of [[0.4, "seal"], [1, "seal"], [2.6, "tag"], [0.3, "spine"]] as const) {
            const box = badgeBox(width, height, { corner, size, shape }, aspect);
            const where = `${format} ${corner} ${size} ${aspect} ${shape}`;
            expect(box.w, where).toBeGreaterThan(0);
            expect(box.h, where).toBeGreaterThan(0);
            expect(box.x, where).toBeGreaterThanOrEqual(0);
            expect(box.y, where).toBeGreaterThanOrEqual(0);
            expect(box.x + box.w, where).toBeLessThanOrEqual(width);
            expect(box.y + box.h, where).toBeLessThanOrEqual(height);
          }
        }
      }
    }
  });

  it("defaultBadge and badgeUrl: the round seal bottom left, drawn from the storefront's own badge art", () => {
    const badge = defaultBadge("floema-sotd-2026-12-01");
    expect(badge).toEqual({ award: "floema-sotd-2026-12-01", shape: "seal", theme: "light", corner: "bl", size: 0.24 });
    expect(badge.size).toBeGreaterThanOrEqual(BADGE_SIZE_MIN);
    expect(badge.size).toBeLessThanOrEqual(BADGE_SIZE_MAX);
    expect(badgeUrl(badge)).toBe(`${STOREFRONT_URL}/badge/floema-sotd-2026-12-01/png?shape=seal&theme=light`);
    expect(badgeUrl({ award: "a b/c?d", shape: "tag", theme: "dark" })).toBe(`${STOREFRONT_URL}/badge/a%20b%2Fc%3Fd/png?shape=tag&theme=dark`);
  });

  it("minZoom: a scene zooms out past its photo only where its flat background reaches every edge", () => {
    expect(minZoom(true)).toBe(ZOOM_OUT_MIN);
    expect(minZoom(false)).toBe(1);
    expect(minZoom(undefined)).toBe(1);
    expect(ZOOM_OUT_MIN).toBeGreaterThan(0);
    expect(ZOOM_OUT_MIN).toBeLessThan(1);
    expect(ZOOM_MAX).toBeGreaterThan(1);
  });

  it("frameScene: frames a scene around its screen for a shape, within the zoom limits", () => {
    // A 4000 x 3000 photo with a 2000 x 1200 screen in its middle.
    const centred = { stage: [4000, 3000] as [number, number], quad: [1000, 900, 3000, 900, 3000, 2100, 1000, 2100] };
    // Wide (1920 x 1080): the screen takes 58% of the height first; it sits in the middle.
    expect(frameScene(centred, 1920, 1080)).toEqual({ zoom: 1.09, panX: 0.5, panY: 0.5 });
    // A screen left of the middle: the frame goes as far left as the photo allows.
    expect(frameScene({ ...centred, quad: [500, 900, 2500, 900, 2500, 2100, 500, 2100] }, 1920, 1080)).toEqual({ zoom: 1.09, panX: 0, panY: 0.5 });
    // Portrait (1440 x 1800): the scene would have to shrink below the picture. Without a background that continues it covers the picture (zoom 1) ...
    expect(frameScene(centred, 1440, 1800)).toEqual({ zoom: 1, panX: 0.5, panY: 0.5 });
    // ... with one (extend) it is zoomed out until the screen takes 58% of the width.
    expect(frameScene({ ...centred, extend: true }, 1440, 1800)).toEqual({ zoom: 0.7, panX: 0.5, panY: 0.5 });
    // A larger share of the picture for the screen zooms in.
    expect(frameScene({ ...centred, extend: true }, 1440, 1800, 0.8).zoom).toBeGreaterThan(0.7);

    // Never past the limits: a tiny screen stops at the closest zoom, a huge one at the furthest.
    expect(frameScene({ stage: [4000, 3000], quad: [1950, 1470, 2050, 1470, 2050, 1530, 1950, 1530] }, 1920, 1080).zoom).toBe(ZOOM_MAX);
    const huge = { stage: [4000, 3000] as [number, number], quad: [100, 100, 3900, 100, 3900, 2900, 100, 2900], extend: true };
    expect(frameScene(huge, SHAPES.story.width, SHAPES.story.height).zoom).toBe(ZOOM_OUT_MIN);
    expect(frameScene({ ...huge, extend: false }, SHAPES.story.width, SHAPES.story.height).zoom).toBe(1);

    // Whatever the scene and the shape, the framing is one the Cover tool's sliders can show.
    for (const format of Object.keys(SHAPES) as MockupFormat[]) {
      for (const extend of [true, false]) {
        for (const quad of [centred.quad, huge.quad, [0, 0, 400, 0, 400, 300, 0, 300], [3600, 2700, 4000, 2700, 4000, 3000, 3600, 3000]]) {
          const view = frameScene({ stage: [4000, 3000], quad, extend }, SHAPES[format].width, SHAPES[format].height);
          const where = `${format} ${extend} ${quad.join(",")}`;
          expect(view.zoom, where).toBeGreaterThanOrEqual(minZoom(extend));
          expect(view.zoom, where).toBeLessThanOrEqual(ZOOM_MAX);
          for (const pan of [view.panX, view.panY]) {
            expect(pan, where).toBeGreaterThanOrEqual(0);
            expect(pan, where).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });
});

describe("postVideo: a video picked from the device", () => {
  it("postVideoProblem takes videos by type or by name, up to 1 GB before converting", () => {
    expect(postVideoProblem({ type: "video/mp4", size: 30 * MB, name: "clip.mp4" })).toBeNull();
    expect(postVideoProblem({ type: "video/quicktime", size: 300 * MB, name: "IMG_0042.MOV" })).toBeNull();
    expect(postVideoProblem({ type: "video/webm", size: 1000 })).toBeNull(); // no name at all
    // Some phones and file pickers give no type: the name decides.
    for (const name of ["clip.mp4", "CLIP.MOV", "clip.m4v", "clip.webm", "clip.mkv"]) expect(postVideoProblem({ type: "", size: 1000, name }), name).toBeNull();
    expect(postVideoProblem({ type: "application/octet-stream", size: 1000, name: "clip.mkv" })).toBeNull();

    for (const file of [
      { type: "image/png", size: 1000, name: "shot.png" },
      { type: "", size: 1000, name: "clip.mp4.txt" },
      { type: "", size: 1000, name: "mp4" },
      { type: "", size: 1000 },
      { type: "audio/mpeg", size: 1000, name: "narration.mp3" },
    ]) {
      expect(postVideoProblem(file), file.name).toBe("Pick a video (MP4 or MOV).");
    }
    expect(postVideoProblem({ type: "video/mp4", size: 0, name: "clip.mp4" })).toBe("That file is empty.");
    expect(postVideoProblem({ type: "video/mp4", size: POST_VIDEO_INPUT_MAX, name: "clip.mp4" })).toBeNull();
    expect(postVideoProblem({ type: "video/mp4", size: POST_VIDEO_INPUT_MAX + 1, name: "clip.mp4" })).toMatch(/over 1 GB/);
    expect(POST_VIDEO_INPUT_MAX).toBe(1024 * MB);
  });

  it("keeps the server's limit for the file that is uploaded", () => {
    expect(POST_VIDEO_MAX_BYTES).toBe(SOCIAL_VIDEO_MAX_BYTES);
  });
});

describe("upload: pictures going up from the browser", () => {
  const auth = {
    token: "signed.jwt.token",
    uploadUrl: UPLOAD_V2_URL,
    params: { fileName: "shemoqmedi-post-floema.jpg", folder: "/social/graphics", useUniqueFileName: "true" as const, overwriteFile: "false" as const, tags: "social,upload", checks: '"file.size" <= "5mb"' },
  };
  const stored = { fileId: "file_made_0001", url: `${IK}/social/graphics/shemoqmedi-post-floema_x1.jpg`, filePath: "/social/graphics/shemoqmedi-post-floema_x1.jpg" };

  /** ImageKit's upload API: records each form, answers with the stored file. */
  function fakeUpload(answer: Record<string, unknown> = {}) {
    const forms: { url: string; form: FormData }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        forms.push({ url: String(input), form: init?.body as FormData });
        return json({ ...stored, ...answer });
      }),
    );
    return forms;
  }

  it("uploadMadePicture sends the JPEG with the signed fields and registers the mockup's recipe", async () => {
    const forms = fakeUpload({ size: 1234 });
    const getAuth = vi.fn(async () => auth);
    const register = vi.fn(async () => "media-id");
    const picture = { blob: new Blob([new Uint8Array(2000)], { type: "image/jpeg" }), width: 1440, height: 1800 };
    const recipe = { source: `${IK}/listings/floema/floema-website-cover.webp`, mockup: SCENE };

    const picked = await uploadMadePicture(picture, "floema", getAuth, register, recipe);
    expect(getAuth).toHaveBeenCalledWith({ name: "floema", contentType: "image/jpeg" });
    expect(forms).toHaveLength(1);
    expect(forms[0].url).toBe(UPLOAD_V2_URL);
    const { form } = forms[0];
    expect(form.get("token")).toBe("signed.jwt.token");
    for (const [key, value] of Object.entries(auth.params)) expect(form.get(key), key).toBe(value);
    const sent = form.get("file") as File;
    expect([sent.name, sent.size, sent.type]).toEqual(["shemoqmedi-post-floema.jpg", 2000, "image/jpeg"]);
    // The size ImageKit reports, the picture's own dimensions when ImageKit gives none.
    expect(register).toHaveBeenCalledWith({ ...stored, size: 1234, width: 1440, height: 1800, contentType: "image/jpeg", source: recipe.source, mockup: SCENE });
    expect(picked).toEqual({ kind: "image", url: stored.url, role: "mockup", width: 1440, height: 1800, mockup: { sourceUrl: recipe.source, settings: SCENE } });
  });

  it("uploadMadePicture without a recipe (an image with a badge) is a plain graphic", async () => {
    fakeUpload({ width: 1080, height: 1350 });
    const register = vi.fn(async () => "media-id");
    const picture = { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }), width: 2160, height: 2700 };
    const picked = await uploadMadePicture(picture, "floema", async () => auth, register);
    // ImageKit's own dimensions win; no source and no settings are sent.
    expect(register).toHaveBeenCalledWith({ ...stored, size: 500, width: 1080, height: 1350, contentType: "image/jpeg" });
    expect(picked).toEqual({ kind: "image", url: stored.url, role: "graphic", width: 1080, height: 1350, mockup: null });
  });

  it("uploadMadePicture refuses a picture over 5 MB before asking for a signature, and passes on ImageKit's refusal", async () => {
    const forms = fakeUpload();
    const getAuth = vi.fn(async () => auth);
    const register = vi.fn(async () => "media-id");
    const big = { blob: new Blob([new Uint8Array(UPLOAD_MAX_BYTES + 1)], { type: "image/jpeg" }), width: 1440, height: 1800 };
    await expect(uploadMadePicture(big, "floema", getAuth, register)).rejects.toThrow(/over 5 MB/);
    expect(getAuth).not.toHaveBeenCalled();
    expect(forms).toHaveLength(0);

    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "Your request contains invalid token." }, 403)));
    const picture = { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }), width: 1440, height: 1800 };
    await expect(uploadMadePicture(picture, "floema", getAuth, register)).rejects.toThrow("Upload failed: Your request contains invalid token.");
    expect(register).not.toHaveBeenCalled();
  });

  it("uploadDeviceImage refuses a file that is not a still image before reading or uploading it", async () => {
    const forms = fakeUpload();
    const getAuth = vi.fn(async () => auth);
    const register = vi.fn(async () => "media-id");
    const file = (name: string, type: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type });
    await expect(uploadDeviceImage(file("clip.mp4", "video/mp4"), "floema", getAuth, register)).rejects.toThrow(/Pick an image/);
    await expect(uploadDeviceImage(file("anim.gif", "image/gif"), "floema", getAuth, register)).rejects.toThrow(/still image/);
    await expect(uploadDeviceImage(file("empty.png", "image/png", 0), "floema", getAuth, register)).rejects.toThrow(/empty/);
    expect(getAuth).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(forms).toHaveLength(0);
  });
});
