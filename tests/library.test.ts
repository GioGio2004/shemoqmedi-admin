/// <reference types="vite/client" />
// The Studio's library (components/studio/library): every picture and video
// uploaded or made in the Studio, to use again without uploading it again.
// Which rows are in it (convex/lib/mediaEntry.ts isLibraryRow, libraryLimit)
// and the two admin queries on top (media.library, media.libraryByIds).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { LIBRARY_BY_IDS_MAX } from "../convex/media";
import { LIBRARY_LIMIT_DEFAULT, LIBRARY_LIMIT_MAX, SOCIAL_VIDEO_MAX_BYTES, isLibraryRow, libraryLimit } from "../convex/lib/mediaEntry";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

const IK = "https://ik.imagekit.io/shemoqmedi";
const R2 = "https://pub-test.r2.dev";

/** How a scene picture or video was made (convex/lib/mockup.ts vMockup). */
const SCENE = { scene: "laptop-float", zoom: 1.2, panX: 0.5, panY: 0.4, focusX: 0.5, focusY: 0, spill: true, fit: "width" as const, format: "portrait" as const };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-03T08:00:00Z"));
  vi.stubEnv("R2_PUBLIC_URL", R2);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// ─────────────────────────────────────────────────────────────────────────────
// Which rows are in the library
// ─────────────────────────────────────────────────────────────────────────────

describe("isLibraryRow", () => {
  const row = (filePath: string, kind: "image" | "video", invalid?: boolean, file?: { contentType: string; size: number }) => ({
    filePath,
    kind,
    invalid,
    contentType: file?.contentType ?? (kind === "video" ? "video/mp4" : "image/jpeg"),
    size: file?.size ?? 2_000_000,
  });

  it("takes Studio pictures and videos, a mockup's source included", () => {
    expect(isLibraryRow(row("/social/graphics/shemoqmedi-post-floema.jpg", "image"))).toBe(true);
    expect(isLibraryRow(row("/social/carousels/floema-x1/2.jpg", "image"))).toBe(true);
    expect(isLibraryRow(row("/social/uploads/floema-video-0123456789.mp4", "video"))).toBe(true);
    expect(isLibraryRow(row("/social/floema/floema-reel-abc123.mp4", "video"))).toBe(true);
  });

  it("leaves out listing files, other folders and files that failed their check", () => {
    expect(isLibraryRow(row("/listings/floema/floema-website-cover.webp", "image"))).toBe(false);
    expect(isLibraryRow(row("/listings/floema/floema-website-preview-abc.mp4", "video"))).toBe(false);
    expect(isLibraryRow(row("/guides/setup/setup-step.webp", "image"))).toBe(false);
    // A picture outside the post picture folders, even under /social/.
    expect(isLibraryRow(row("/social/uploads/odd.jpg", "image"))).toBe(false);
    expect(isLibraryRow(row("/elsewhere/clip.mp4", "video"))).toBe(false);
    expect(isLibraryRow(row("/social/graphics/shemoqmedi-post-bad.jpg", "image", true))).toBe(false);
    expect(isLibraryRow(row("/social/uploads/bad-video-0123456789.mp4", "video", true))).toBe(false);
  });

  it("leaves out videos a post can't carry: the removed reel editor's MOV / WebM clips and anything over 100 MB", () => {
    expect(isLibraryRow(row("/social/x/x-clip-0123456789.mov", "video", false, { contentType: "video/quicktime", size: 2_000_000 }))).toBe(false);
    expect(isLibraryRow(row("/social/x/x-clip-0123456789.webm", "video", false, { contentType: "video/webm", size: 2_000_000 }))).toBe(false);
    expect(isLibraryRow(row("/social/x/x-clip-0123456789.mp4", "video", false, { contentType: "video/mp4", size: SOCIAL_VIDEO_MAX_BYTES + 1 }))).toBe(false);
    expect(isLibraryRow(row("/social/uploads/a-video-0123456789.mp4", "video", false, { contentType: "video/mp4", size: SOCIAL_VIDEO_MAX_BYTES }))).toBe(true);
  });

  it("filters by kind", () => {
    const picture = row("/social/graphics/a.jpg", "image");
    const video = row("/social/uploads/a-video-0123456789.mp4", "video");
    expect(isLibraryRow(picture, "image")).toBe(true);
    expect(isLibraryRow(picture, "video")).toBe(false);
    expect(isLibraryRow(video, "video")).toBe(true);
    expect(isLibraryRow(video, "image")).toBe(false);
    expect(isLibraryRow(row("/listings/floema/cover.webp", "image"), "image")).toBe(false);
  });
});

describe("libraryLimit", () => {
  it("is a whole number from 1 to the maximum, the default when absent or not a number", () => {
    expect(LIBRARY_LIMIT_DEFAULT).toBe(60);
    expect(LIBRARY_LIMIT_MAX).toBe(200);
    expect(libraryLimit(undefined)).toBe(60);
    expect(libraryLimit(Number.NaN)).toBe(60);
    expect(libraryLimit(Number.POSITIVE_INFINITY)).toBe(60);
    expect(libraryLimit(0)).toBe(1);
    expect(libraryLimit(-5)).toBe(1);
    expect(libraryLimit(2.9)).toBe(2);
    expect(libraryLimit(120)).toBe(120);
    expect(libraryLimit(500)).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The queries
// ─────────────────────────────────────────────────────────────────────────────

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("users", { externalId: "member", name: "Member", email: "member@example.com", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { externalId: "admin", name: "Admin", email: "admin@example.com", role: "admin", createdAt: now, updatedAt: now });
  });
  return { t, admin: t.withIdentity({ subject: "admin" }), member: t.withIdentity({ subject: "member" }) };
}
type Env = Awaited<ReturnType<typeof setup>>;

/** One tick later, so the next row is clearly newer (the library is newest first). */
const tick = () => vi.setSystemTime(Date.now() + 1000);

type Extra = Partial<Pick<Doc<"media">, "width" | "height" | "durationSec" | "invalid" | "mockupOf" | "mockup" | "contentType" | "size">>;

let n = 0;
/** An ImageKit picture row. */
async function picture(env: Env, path: string, extra: Extra = {}) {
  n += 1;
  const row = { fileId: `ikfile${n}`, url: `${IK}${path}`, filePath: path, kind: "image" as const, contentType: "image/jpeg", size: 200_000, width: 1080, height: 1350, createdAt: Date.now(), ...extra };
  const id = await env.t.run((ctx) => ctx.db.insert("media", row));
  tick();
  return { id, url: row.url };
}

/** An R2 video row (key without the leading slash). */
async function video(env: Env, key: string, extra: Extra = {}) {
  const url = `${R2}/${key}`;
  const row = { store: "r2" as const, fileId: key, url, filePath: `/${key}`, kind: "video" as const, contentType: "video/mp4", size: 2_000_000, width: 1080, height: 1920, createdAt: Date.now(), ...extra };
  const id = await env.t.run((ctx) => ctx.db.insert("media", row));
  tick();
  return { id, url };
}

/** Every kind of row, oldest first; returns them by name. */
async function fill(env: Env) {
  const shot = await picture(env, "/listings/floema/floema-website-cover.webp", { width: 1440, height: 3200 });
  const preview = await video(env, "listings/floema/floema-website-preview-abc1234567.mp4");
  const upload = await picture(env, "/social/graphics/shemoqmedi-post-floema_1.jpg", { width: 2000, height: 1500 });
  const fromUpload = await picture(env, "/social/graphics/shemoqmedi-post-floema_2.jpg", { mockupOf: upload.id, mockup: SCENE });
  const fromShot = await picture(env, "/social/graphics/shemoqmedi-post-floema_3.jpg", { mockupOf: shot.id, mockup: SCENE });
  const slide = await picture(env, "/social/carousels/floema-x1/2.jpg");
  const bad = await picture(env, "/social/graphics/shemoqmedi-post-bad.jpg", { invalid: true });
  const clip = await video(env, "social/uploads/floema-video-0123456789.mp4", { durationSec: 24 });
  const sceneClip = await video(env, "social/uploads/floema-video-scene-abcdefghij.mp4", { durationSec: 24, mockupOf: clip.id, mockup: SCENE });
  const reel = await video(env, "social/floema/floema-reel-abc123.mp4");
  // A clip left by the removed reel editor: a MOV no post can carry.
  const oldClip = await video(env, "social/floema/floema-clip-0123456789.mov", { contentType: "video/quicktime" });
  return { shot, preview, upload, fromUpload, fromShot, slide, bad, clip, sceneClip, reel, oldClip };
}

describe("media.library", () => {
  it("is for admins only", async () => {
    const env = await setup();
    await expect(env.t.query(api.media.library, {})).rejects.toThrow(/Unauthenticated/);
    await expect(env.member.query(api.media.library, {})).rejects.toThrow(/admin/);
  });

  it("lists Studio pictures and videos newest first, a mockup's source included", async () => {
    const env = await setup();
    const r = await fill(env);
    const { items, more } = await env.admin.query(api.media.library, {});
    expect(more).toBe(false);
    // Never a listing screenshot, a listing preview video, a file that failed its check or an old MOV clip.
    expect(items.map((i) => i.id)).toEqual([r.reel.id, r.sceneClip.id, r.clip.id, r.slide.id, r.fromShot.id, r.fromUpload.id, r.upload.id]);

    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get(r.sceneClip.id)).toEqual({
      id: r.sceneClip.id,
      kind: "video",
      role: "other",
      url: r.sceneClip.url,
      folder: "/social/uploads",
      contentType: "video/mp4",
      size: 2_000_000,
      width: 1080,
      height: 1920,
      createdAt: expect.any(Number),
      durationSec: 24,
      mockup: { sourceUrl: r.clip.url, settings: SCENE },
    });
    expect(byId.get(r.clip.id)).toMatchObject({ kind: "video", durationSec: 24, mockup: null });
    expect(byId.get(r.reel.id)).toMatchObject({ kind: "video", role: "reel", durationSec: null, mockup: null });
    expect(byId.get(r.fromUpload.id)).toMatchObject({ kind: "image", role: "graphic", durationSec: null, mockup: { sourceUrl: r.upload.url, settings: SCENE } });
    expect(byId.get(r.fromShot.id)!.mockup).toEqual({ sourceUrl: r.shot.url, settings: SCENE });
    expect(byId.get(r.upload.id)).toMatchObject({ role: "graphic", width: 2000, height: 1500, mockup: null });
    expect(byId.get(r.slide.id)).toMatchObject({ role: "carousel", folder: "/social/carousels/floema-x1" });
  });

  it("filters by kind", async () => {
    const env = await setup();
    const r = await fill(env);
    const pictures = await env.admin.query(api.media.library, { kind: "image" });
    expect(pictures.items.map((i) => i.id)).toEqual([r.slide.id, r.fromShot.id, r.fromUpload.id, r.upload.id]);
    const videos = await env.admin.query(api.media.library, { kind: "video" });
    expect(videos.items.map((i) => i.id)).toEqual([r.reel.id, r.sceneClip.id, r.clip.id]);
    expect(videos.items.every((i) => i.kind === "video")).toBe(true);
  });

  it("returns at most `limit` items and says when there are more", async () => {
    const env = await setup();
    const r = await fill(env);
    const two = await env.admin.query(api.media.library, { limit: 2 });
    expect(two.items.map((i) => i.id)).toEqual([r.reel.id, r.sceneClip.id]);
    expect(two.more).toBe(true);
    expect((await env.admin.query(api.media.library, { limit: 7 })).more).toBe(false);
    expect((await env.admin.query(api.media.library, { limit: 6 })).more).toBe(true);
    expect((await env.admin.query(api.media.library, { limit: 2.9 })).items).toHaveLength(2);
    expect((await env.admin.query(api.media.library, { limit: 0 })).items).toHaveLength(1);
    expect((await env.admin.query(api.media.library, { kind: "video", limit: 3 })).more).toBe(false);
    expect((await env.admin.query(api.media.library, { kind: "image", limit: 3 })).more).toBe(true);
  });
});

describe("media.libraryByIds", () => {
  it("is for admins only", async () => {
    const env = await setup();
    await expect(env.t.query(api.media.libraryByIds, { ids: [] })).rejects.toThrow(/Unauthenticated/);
    await expect(env.member.query(api.media.libraryByIds, { ids: [] })).rejects.toThrow(/admin/);
  });

  it("returns library items in the order asked and skips the rest", async () => {
    const env = await setup();
    const r = await fill(env);
    const gone = await picture(env, "/social/graphics/shemoqmedi-post-gone.jpg");
    await env.t.run((ctx) => ctx.db.delete(gone.id));

    const items = await env.admin.query(api.media.libraryByIds, {
      ids: [r.clip.id, "not-an-id", r.shot.id, r.fromUpload.id, gone.id, r.bad.id, r.preview.id, r.oldClip.id, r.clip.id, r.upload.id],
    });
    // A stale link, a deleted row, a file that failed its check, listing files and an old MOV clip are left out; a repeat counts once.
    expect(items.map((i) => i.id)).toEqual([r.clip.id, r.fromUpload.id, r.upload.id]);
    expect(items[0]).toMatchObject({ kind: "video", url: r.clip.url, durationSec: 24, mockup: null });
    expect(items[1].mockup).toEqual({ sourceUrl: r.upload.url, settings: SCENE });
    expect(await env.admin.query(api.media.libraryByIds, { ids: [] })).toEqual([]);
  });

  it(`reads the first ${LIBRARY_BY_IDS_MAX} ids only`, async () => {
    const env = await setup();
    const ids: Id<"media">[] = [];
    for (let i = 0; i < LIBRARY_BY_IDS_MAX + 2; i++) ids.push((await picture(env, `/social/graphics/shemoqmedi-post-many_${i}.jpg`)).id);
    const items = await env.admin.query(api.media.libraryByIds, { ids });
    expect(items.map((i) => i.id)).toEqual(ids.slice(0, LIBRARY_BY_IDS_MAX));
  });
});
