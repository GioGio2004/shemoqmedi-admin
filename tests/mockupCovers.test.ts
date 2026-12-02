/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { homography } from "../lib/mockup/compose";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const settings = { scene: "laptop-float", zoom: 1.2, panX: 0.49, panY: 0.42, focusX: 0.5, focusY: 0, spill: true };

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  await t.run((ctx) =>
    Promise.all([
      ctx.db.insert("users", { externalId: "admin", name: "Admin", email: "a@example.com", role: "admin", createdAt: now, updatedAt: now }),
      ctx.db.insert("users", { externalId: "member", name: "Member", email: "m@example.com", createdAt: now, updatedAt: now }),
    ]),
  );
  const admin = t.withIdentity({ subject: "admin" });
  const image = (name: string) =>
    t.run((ctx) =>
      ctx.db.insert("media", {
        fileId: `ik-${name}`,
        url: `https://ik.imagekit.io/shemoqmedi/listings/floema/${name}.webp`,
        filePath: `/listings/floema/${name}.webp`,
        kind: "image",
        contentType: "image/webp",
        size: 200_000,
        createdAt: now,
      }),
    );
  const cover = await image("cover");
  const { id } = await admin.mutation(api.admin.createListing, {
    title: "Floema",
    tagline: "Furniture, quietly.",
    url: "https://floema.pt",
    categories: ["architecture"],
    technologies: ["WebGL"],
    region: "global",
    creatorTier: "agency",
    creditName: "Bürocratik",
    coverId: cover,
    status: "in_voting",
    isClaimed: false,
  });
  return { t, admin, member: t.withIdentity({ subject: "member" }), id, cover, image };
}

const exists = (t: ReturnType<typeof convexTest>, mediaId: Id<"media">) => t.run((ctx) => ctx.db.get(mediaId));

describe("mockup covers (Cover tool)", () => {
  it("puts a mockup in the cover's place and keeps the original", async () => {
    const { t, admin, id, cover, image } = await setup();
    const mock = await image("cover-mockup");
    await admin.mutation(api.listings.applyMockup, { id, target: cover, composite: mock, mockup: settings });

    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.coverId).toBe(mock);
    expect(detail?.coverMockup?.sourceId).toBe(cover);
    expect(detail?.coverMockup?.settings.scene).toBe("laptop-float");
    expect(await exists(t, cover)).not.toBeNull();
  });

  it("re-editing replaces the old mockup, never the original", async () => {
    const { t, admin, id, cover, image } = await setup();
    const first = await image("m1");
    const second = await image("m2");
    await admin.mutation(api.listings.applyMockup, { id, target: cover, composite: first, mockup: settings });
    await admin.mutation(api.listings.applyMockup, { id, target: first, composite: second, mockup: { ...settings, zoom: 1.5 } });

    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.coverId).toBe(second);
    expect(detail?.coverMockup?.sourceId).toBe(cover);
    expect(await exists(t, first)).toBeNull();
    expect(await exists(t, cover)).not.toBeNull();
  });

  it("goes back to the original and deletes the mockup", async () => {
    const { t, admin, id, cover, image } = await setup();
    const mock = await image("m1");
    await admin.mutation(api.listings.applyMockup, { id, target: cover, composite: mock, mockup: settings });
    await admin.mutation(api.listings.revertMockup, { id, target: mock });

    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.coverId).toBe(cover);
    expect(detail?.coverMockup).toBeNull();
    expect(await exists(t, mock)).toBeNull();
    expect(await exists(t, cover)).not.toBeNull();
  });

  it("removing a gallery mockup removes its original too", async () => {
    const { t, admin, id, image } = await setup();
    const shot = await image("screenshot-2");
    await admin.mutation(api.listings.addGalleryImage, { id, storageId: shot });
    const mock = await image("screenshot-2-mockup");
    await admin.mutation(api.listings.applyMockup, { id, target: shot, composite: mock, mockup: settings });
    expect((await admin.query(api.listings.reviewDetail, { id }))?.gallery[0].mockup?.sourceId).toBe(shot);

    await admin.mutation(api.listings.removeGalleryImage, { id, storageId: mock });
    expect(await exists(t, mock)).toBeNull();
    expect(await exists(t, shot)).toBeNull();
  });

  it("a mockup made in the create form keeps its original", async () => {
    const { t, admin, image } = await setup();
    const original = await image("new-cover");
    const mock = await image("new-cover-mockup");
    await admin.mutation(api.listings.linkMockup, { composite: mock, original, mockup: settings });
    const { id } = await admin.mutation(api.admin.createListing, {
      title: "Sufra",
      tagline: "Food, plainly.",
      url: "https://sufra.example",
      categories: ["architecture"],
      technologies: ["WebGL"],
      region: "global",
      creatorTier: "agency",
      creditName: "Sufra",
      coverId: mock,
      status: "in_voting",
      isClaimed: false,
    });
    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.coverId).toBe(mock);
    expect(detail?.coverMockup?.sourceId).toBe(original);
    expect(await exists(t, original)).not.toBeNull();
  });

  it("is admin-only", async () => {
    const { member, id, cover, image } = await setup();
    const mock = await image("m1");
    await expect(member.mutation(api.listings.applyMockup, { id, target: cover, composite: mock, mockup: settings })).rejects.toThrow();
  });
});

describe("preview videos in a scene (Cover tool)", () => {
  const R2 = "https://pub-test.r2.dev";
  async function withVideo() {
    const env = await setup();
    const now = Date.now();
    const video = (name: string) =>
      env.t.run((ctx) =>
        ctx.db.insert("media", {
          store: "r2",
          fileId: `listings/floema/${name}.mp4`,
          url: `${R2}/listings/floema/${name}.mp4`,
          filePath: `/listings/floema/${name}.mp4`,
          kind: "video",
          contentType: "video/mp4",
          size: 8_000_000,
          width: 1920,
          height: 1080,
          durationSec: 20,
          createdAt: now,
        }),
      );
    const preview = await video("floema-website-preview");
    await env.admin.mutation(api.listings.replaceMedia, { id: env.id, kind: "video", storageId: preview });
    return { ...env, video, preview };
  }

  it("puts a video in the scene in the preview video's place and keeps the original", async () => {
    const { t, admin, id, preview, video } = await withVideo();
    const before = await admin.query(api.listings.reviewDetail, { id });
    expect(before?.videoId).toBe(preview);
    expect(before?.videoMockup).toBeNull();

    const mock = await video("floema-website-preview-mockup");
    await admin.mutation(api.listings.applyMockup, { id, target: preview, composite: mock, mockup: settings });
    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.videoId).toBe(mock);
    expect(detail?.videoMockup?.sourceId).toBe(preview);
    expect(detail?.videoMockup?.settings.scene).toBe("laptop-float");
    expect(await exists(t, preview)).not.toBeNull();
    // The cover is untouched.
    expect(detail?.coverMockup).toBeNull();
  });

  it("re-editing replaces the old video mockup; going back restores the original", async () => {
    const { t, admin, id, preview, video } = await withVideo();
    const first = await video("m1");
    const second = await video("m2");
    await admin.mutation(api.listings.applyMockup, { id, target: preview, composite: first, mockup: settings });
    await admin.mutation(api.listings.applyMockup, { id, target: first, composite: second, mockup: { ...settings, zoom: 1.4 } });
    expect(await exists(t, first)).toBeNull();
    expect((await admin.query(api.listings.reviewDetail, { id }))?.videoMockup?.sourceId).toBe(preview);

    await admin.mutation(api.listings.revertMockup, { id, target: second });
    const detail = await admin.query(api.listings.reviewDetail, { id });
    expect(detail?.videoId).toBe(preview);
    expect(detail?.videoMockup).toBeNull();
    expect(await exists(t, second)).toBeNull();
    expect(await exists(t, preview)).not.toBeNull();
  });

  it("refuses a picture for the video's place and a video for a picture's place", async () => {
    const { admin, id, cover, preview, video, image } = await withVideo();
    const still = await image("not-a-video");
    await expect(admin.mutation(api.listings.applyMockup, { id, target: preview, composite: still, mockup: settings })).rejects.toThrow();
    const clip = await video("not-a-picture");
    await expect(admin.mutation(api.listings.applyMockup, { id, target: cover, composite: clip, mockup: settings })).rejects.toThrow();
  });

  it("a video put in a scene in the create form keeps its original", async () => {
    const { t, admin, video, image } = await withVideo();
    const original = await video("new-preview");
    const mock = await video("new-preview-mockup");
    await admin.mutation(api.listings.linkMockup, { composite: mock, original, mockup: settings });
    expect((await t.run((ctx) => ctx.db.get(mock)))?.mockupOf).toBe(original);
    // A picture can't be the mockup of a video.
    const still = await image("still");
    await expect(admin.mutation(api.listings.linkMockup, { composite: still, original, mockup: settings })).rejects.toThrow();
  });
});

describe("mockup corner mapping", () => {
  it("maps the screen's corners exactly", () => {
    const quad = [897.87, 738.5, 2942.79, 972.66, 3145.35, 2193.15, 977.96, 2065.23];
    const H = homography(
      [[0, 0], [2283, 0], [2283, 1457], [0, 1457]],
      [[quad[0], quad[1]], [quad[2], quad[3]], [quad[4], quad[5]], [quad[6], quad[7]]],
    );
    const map = (x: number, y: number) => {
      const w = H[6] * x + H[7] * y + H[8];
      return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
    };
    const [x, y] = map(2283, 1457);
    expect(x).toBeCloseTo(3145.35, 3);
    expect(y).toBeCloseTo(2193.15, 3);
  });
});
