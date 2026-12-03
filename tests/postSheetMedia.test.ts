// The post sheet's media editor (components/studio/queue/mediaEdit.ts): the
// media lists it sends to social.update (replace / move / remove / add), the
// Feed / Story switch, the labels, the optimistic copy of the post and the
// upload checks. Contract: docs/post-editing.md.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IG_MAX_RATIO as SERVER_IG_MAX, IG_MIN_RATIO as SERVER_IG_MIN, STORY_RATIO as SERVER_STORY } from "../convex/lib/socialApi";
import { LIMITS } from "../convex/lib/taxonomy";
import { SOCIAL_MAX_HEIGHT, SOCIAL_MAX_WIDTH } from "../convex/media";
import {
  IG_MAX_RATIO,
  IG_MIN_RATIO,
  STORY_RATIO,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_HEIGHT,
  UPLOAD_MAX_SIDE,
  addProblem,
  appendItems,
  detailsFor,
  fitSide,
  itemKeys,
  itemNotes,
  itemTitle,
  mockupLabel,
  moveItem,
  optimisticDetail,
  paddedOnInstagram,
  pickedFileProblem,
  removeItem,
  removeNote,
  replaceItem,
  storyItemProblem,
  storySwitch,
  uploadAsIs,
  type MediaDetail,
  type MediaItem,
  type MockupOf,
  type PostDetailData,
} from "../components/studio/queue/mediaEdit";

const IK = "https://ik.imagekit.io/acct/social/graphics";
const img = (name: string, extra: Partial<MediaItem> = {}): MediaItem => ({ kind: "image", url: `${IK}/${name}.jpg`, role: "graphic", ...extra });
const detail = (m: MediaItem, extra: Partial<MediaDetail> = {}): MediaDetail => ({ url: m.url, mediaId: null, kind: m.kind, width: 1080, height: 1350, durationSec: null, mockup: null, ...extra });
/** A Studio mockup's recipe: the screenshot it was made from and the scene settings. */
const mockup: MockupOf = {
  sourceUrl: "https://ik.imagekit.io/acct/listings/kencho/shot.webp",
  settings: { scene: "laptop-float", zoom: 1.2, panX: 0.5, panY: 0.4, focusX: 0.5, focusY: 0, spill: true, format: "portrait" },
};

function post(media: MediaItem[], extra: Partial<PostDetailData> = {}): PostDetailData {
  return {
    id: "p1" as PostDetailData["id"],
    kind: "award",
    status: "waiting",
    listing: null,
    facts: null,
    captions: { instagram: "Hello" },
    media,
    placement: "feed",
    scheduledFor: null,
    note: null,
    error: null,
    results: [],
    publishing: false,
    publishingUntil: null,
    createdAt: 1,
    approvedAt: null,
    sentAt: null,
    mediaDetails: media.map((m) => detail(m)),
    instagramProblem: null,
    ...extra,
  };
}

describe("rules match the server", () => {
  it("uses the server's Instagram ratios, story ratio and upload limits", () => {
    expect(IG_MIN_RATIO).toBe(SERVER_IG_MIN);
    expect(IG_MAX_RATIO).toBe(SERVER_IG_MAX);
    expect(STORY_RATIO).toBe(SERVER_STORY);
    expect(UPLOAD_MAX_BYTES).toBe(LIMITS.imageBytes);
    // media.registerSocial takes a post picture up to 4096 px wide and 8192 px tall.
    expect(UPLOAD_MAX_SIDE).toBe(SOCIAL_MAX_WIDTH);
    expect(UPLOAD_MAX_HEIGHT).toBe(SOCIAL_MAX_HEIGHT);
  });
});

describe("media lists for social.update", () => {
  const a = img("a");
  const b = img("b", { networks: ["threads"] });
  const c = img("c", { role: "screenshot" });

  it("moves an item and clamps the target", () => {
    expect(moveItem([a, b, c], 0, 2).map((m) => m.url)).toEqual([b.url, c.url, a.url]);
    expect(moveItem([a, b, c], 2, 0).map((m) => m.url)).toEqual([c.url, a.url, b.url]);
    expect(moveItem([a, b, c], 1, 9).map((m) => m.url)).toEqual([a.url, c.url, b.url]);
    expect(moveItem([a, b, c], 1, 1)).toEqual([a, b, c]);
  });

  it("removes one item", () => {
    expect(removeItem([a, b, c], 1)).toEqual([a, c]);
  });

  it("replaces an item in place, keeping its networks and taking the new role and kind", () => {
    const out = replaceItem([a, b, c], 1, { kind: "image", url: `${IK}/new.jpg`, role: "upload" });
    expect(out[1]).toEqual({ kind: "image", url: `${IK}/new.jpg`, role: "upload", networks: ["threads"] });
    expect(out[0]).toEqual(a);
    const video = replaceItem([a], 0, { kind: "video", url: "https://r2.example/v.mp4", role: "preview" });
    expect(video[0]).toEqual({ kind: "video", url: "https://r2.example/v.mp4", role: "preview" });
  });

  it("keeps the hook role of a Threads hook copy", () => {
    const hook = img("h", { role: "hook", networks: ["threads"] });
    expect(replaceItem([hook], 0, { kind: "image", url: `${IK}/x.jpg`, role: "graphic" })[0].role).toBe("hook");
  });

  it("appends up to 10 items in all and sends only kind, url and role", () => {
    const nine = Array.from({ length: 9 }, (_, i) => img(`n${i}`));
    const out = appendItems(nine, [
      { kind: "image", url: `${IK}/x.jpg`, role: "screenshot", width: 1, height: 1, mockup },
      { kind: "image", url: `${IK}/y.jpg`, role: "screenshot" },
    ]);
    expect(out).toHaveLength(10);
    expect(out[9]).toEqual({ kind: "image", url: `${IK}/x.jpg`, role: "screenshot" });
  });

  it("says when nothing more can be added", () => {
    expect(addProblem(10, false)).toMatch(/At most 10/);
    expect(addProblem(9, false)).toBeNull();
    expect(addProblem(1, true)).toMatch(/exactly one/);
    expect(addProblem(0, true)).toBeNull();
  });
});

describe("feed and story", () => {
  const story = img("story");
  const feed = img("feed");
  const sd = detail(story, { width: 1080, height: 1920 });
  const fd = detail(feed);

  it("lets an empty post or one 9:16 item become a story", () => {
    expect(storySwitch([], [])).toEqual({ type: "ok", media: [] });
    expect(storySwitch([story], [sd])).toEqual({ type: "ok", media: [story] });
  });

  it("refuses one item that is not 9:16, and a video outside 3 to 60 s", () => {
    const r = storySwitch([feed], [fd]);
    expect(r.type).toBe("no");
    if (r.type === "no") expect(r.reason).toMatch(/9:16, and this image is 1080x1350/);
    const v: MediaItem = { kind: "video", url: "https://r2.example/v.mp4" };
    const long = storySwitch([v], [detail(v, { width: 1080, height: 1920, durationSec: 75 })]);
    expect(long.type === "no" && long.reason).toMatch(/3 to 60 seconds/);
  });

  it("lets an item of unknown size through (the server checks)", () => {
    expect(storySwitch([feed], [detail(feed, { width: null, height: null })]).type).toBe("ok");
  });

  it("offers to keep the one 9:16 item among several", () => {
    expect(storySwitch([feed, story, feed], [fd, sd, fd])).toEqual({ type: "pick", index: 1, media: [story], drops: 2 });
  });

  it("refuses several items with none, or more than one, at 9:16", () => {
    expect(storySwitch([feed, feed], [fd, fd]).type).toBe("no");
    expect(storySwitch([story, story], [sd, sd]).type).toBe("no");
  });

  it("checks a picked item for a story", () => {
    expect(storyItemProblem({ kind: "image", width: 1080, height: 1920 })).toBeNull();
    expect(storyItemProblem({ kind: "image", width: 1080, height: 1080 })).toMatch(/9:16/);
    expect(storyItemProblem({ kind: "image" })).toBeNull();
    expect(storyItemProblem({ kind: "video", width: 1080, height: 1920, durationSec: 2 })).toMatch(/3 to 60/);
  });
});

describe("labels", () => {
  it("names items: a mockup, a reel or video, then by role or URL", () => {
    const m = img("x");
    expect(itemTitle(m, detail(m, { mockup }))).toBe("Mockup");
    expect(itemTitle(m, detail(m))).toBe("Graphic");
    expect(itemTitle(img("s", { role: "carousel" }), undefined)).toBe("Carousel slide");
    expect(itemTitle({ kind: "image", url: "https://ik.imagekit.io/a/listings/kencho/shot.webp" }, undefined)).toBe("Screenshot");
    expect(itemTitle({ kind: "image", url: "https://cdn.example/a.jpg" }, undefined)).toBe("Image");
    expect(itemTitle(img("u", { role: "upload" }), undefined)).toBe("Upload");
    expect(itemTitle({ kind: "video", url: "https://r2.example/v.mp4" }, undefined)).toBe("Video");
    expect(itemTitle({ kind: "video", url: "https://r2.example/v.mp4", role: "preview" }, undefined)).toBe("Video");
    expect(itemTitle({ kind: "video", url: "https://r2.example/v.mp4", role: "reel" }, undefined)).toBe("Reel");
  });

  it("notes the size, a video's length, a saved scene, the networks and Instagram's white padding", () => {
    const wide = img("wide", { networks: ["threads"] });
    const d = detail(wide, { width: 1600, height: 600 });
    expect(itemNotes(wide, d, { instagram: true, story: false })).toEqual(["1600x600", "Only on Threads", "Padded with white on Instagram"]);
    expect(itemNotes(wide, d, { instagram: false, story: false })).not.toContain("Padded with white on Instagram");
    expect(itemNotes(wide, d, { instagram: true, story: true })).not.toContain("Padded with white on Instagram");
    const m = img("ok");
    expect(itemNotes(m, detail(m, { mockup }), { instagram: true, story: false })).toEqual(["1080x1350", "Scene saved"]);
    expect(itemNotes(m, detail(m), { instagram: true, story: false })).toEqual(["1080x1350"]);
    const v: MediaItem = { kind: "video", url: "https://r2.example/v.mp4", role: "video", networks: ["instagram", "facebook"] };
    expect(itemNotes(v, detail(v, { width: 1080, height: 1920, durationSec: 23.6 }), { instagram: true, story: false })).toEqual(["1080x1920", "24 s", "Only on Instagram and Facebook"]);
    expect(itemNotes(m, undefined, { instagram: true, story: false })).toEqual([]);
  });

  it("pads only ImageKit images outside 4:5 to 1.91:1", () => {
    expect(paddedOnInstagram({ url: `${IK}/a.jpg`, kind: "image", width: 1080, height: 1920 })).toBe(true);
    expect(paddedOnInstagram({ url: `${IK}/a.jpg`, kind: "image", width: 1080, height: 1350 })).toBe(false);
    expect(paddedOnInstagram({ url: "https://example.com/a.jpg", kind: "image", width: 1080, height: 1920 })).toBe(false);
    expect(paddedOnInstagram({ url: `${IK}/a.jpg`, kind: "image", width: null, height: null })).toBe(false);
  });

  it("offers Edit mockup with a saved scene, Put in a scene without, for pictures and videos alike", () => {
    const m = img("x");
    expect(mockupLabel(m, detail(m, { mockup }))).toBe("Edit mockup");
    expect(mockupLabel(m, detail(m))).toBe("Put in a scene");
    expect(mockupLabel(m, undefined)).toBe("Put in a scene");
    const v = { kind: "video" as const, url: "https://r2.example/v.mp4" };
    expect(mockupLabel(v, undefined)).toBe("Put in a scene");
    expect(mockupLabel(v, detail(v, { mockup }))).toBe("Edit mockup");
  });
});

describe("optimistic post", () => {
  it("reorders the details with the media and fills picked files", () => {
    const a = img("a");
    const b = img("b");
    const p = post([a, b], { mediaDetails: [detail(a, { mockup }), detail(b)] });
    const added = { kind: "image" as const, url: `${IK}/up.jpg`, role: "upload", width: 800, height: 1000 };
    // A mockup the Studio just made: its recipe is known before the server answers.
    const made = { kind: "image" as const, url: `${IK}/made.jpg`, role: "mockup", width: 1440, height: 1800, mockup };
    const next = optimisticDetail(p, { media: [b, a, { kind: "image", url: added.url, role: "upload" }, { kind: "image", url: made.url, role: "mockup" }] }, [added, made]);
    expect(next.mediaDetails.map((d) => d.url)).toEqual([b.url, a.url, added.url, made.url]);
    expect(next.mediaDetails[1].mockup).toEqual(mockup);
    expect(next.mediaDetails[2]).toMatchObject({ width: 800, height: 1000, mockup: null });
    expect(next.mediaDetails[3]).toMatchObject({ width: 1440, height: 1800, mockup });
    expect(next.status).toBe("waiting");
  });

  it("sends an approved, scheduled or failed post back to waiting, and keeps a waiting one", () => {
    for (const status of ["approved", "scheduled", "failed"] as const) {
      const next = optimisticDetail(post([img("a")], { status, error: "x", approvedAt: 5 }), { placement: "story" });
      expect(next).toMatchObject({ status: "waiting", error: null, approvedAt: null, placement: "story" });
    }
    const waiting = post([img("a")]);
    expect(optimisticDetail(waiting, { media: [] })).toMatchObject({ status: "waiting", media: [], mediaDetails: [] });
  });

  it("marks files it knows nothing about as unknown", () => {
    const m = img("z");
    expect(detailsFor([m], [])).toEqual([{ url: m.url, mediaId: null, kind: "image", width: null, height: null, durationSec: null, mockup: null }]);
  });
});

describe("an image from the device", () => {
  it("takes images only, up to 40 MB", () => {
    expect(pickedFileProblem({ type: "image/heic", size: 3_000_000 })).toBeNull();
    expect(pickedFileProblem({ type: "video/mp4", size: 1 })).toMatch(/Pick an image/);
    expect(pickedFileProblem({ type: "image/gif", size: 1 })).toMatch(/still image/);
    expect(pickedFileProblem({ type: "image/png", size: 41 * 1024 * 1024 })).toMatch(/over 40 MB/);
  });

  it("uploads a small JPEG or PNG as it is and redraws the rest", () => {
    expect(uploadAsIs({ type: "image/jpeg", size: 1_000_000 }, 1080, 1350)).toBe(true);
    expect(uploadAsIs({ type: "image/png", size: 6 * 1024 * 1024 }, 1080, 1350)).toBe(false);
    expect(uploadAsIs({ type: "image/webp", size: 100 }, 1080, 1350)).toBe(false);
    expect(uploadAsIs({ type: "image/jpeg", size: 100 }, 5000, 3000)).toBe(false);
    // Width and height have their own limits: a full-page screenshot may be up to 8192 px tall.
    expect(uploadAsIs({ type: "image/png", size: 100 }, 1440, 8192)).toBe(true);
    expect(uploadAsIs({ type: "image/png", size: 100 }, 1440, 8193)).toBe(false);
    expect(uploadAsIs({ type: "image/png", size: 100 }, 8192, 1440)).toBe(false);
  });

  it("scales down to 4096 px wide and 8192 px tall, keeping the shape", () => {
    expect(fitSide(8192, 4096)).toEqual({ width: 4096, height: 2048, scaled: true });
    expect(fitSide(1080, 1350)).toEqual({ width: 1080, height: 1350, scaled: false });
    // Taller than wide is fine up to 8192 px.
    expect(fitSide(4096, 8192)).toEqual({ width: 4096, height: 8192, scaled: false });
    expect(fitSide(2000, 16384)).toEqual({ width: 1000, height: 8192, scaled: true });
  });
});

describe("the list's keys, Remove's wording and the pick sheet's yes", () => {
  it("keys follow each item, not its place (a repeated URL counted)", () => {
    const a = img("a");
    const b = img("b");
    const keys = itemKeys([a, b, { ...a, networks: ["threads"] }]);
    expect(new Set(keys).size).toBe(3);
    const moved = itemKeys([b, a, { ...a, networks: ["threads"] }]);
    expect(moved[0]).toBe(keys[1]);
    expect(moved[1]).toBe(keys[0]);
    const editor = readFileSync("components/studio/queue/MediaEditor.tsx", "utf8");
    expect(editor).toMatch(/key=\{keys\[i\]\}/);
    expect(editor).toMatch(/aria-label=\{`Open item \$\{i \+ 1\}: \$\{name\}`\}/);
  });

  it("says Library for Studio pictures and videos, Listing for the listing's own files", () => {
    const library = "It leaves this post. It stays in the Library.";
    expect(removeNote(img("g"), undefined, false)).toBe(library);
    expect(removeNote(img("u", { role: "upload" }), undefined, false)).toBe(library);
    expect(removeNote(img("m", { role: "mockup" }), undefined, true)).toBe(library);
    // A mockup is known by its recipe, whatever its role says.
    const shot: MediaItem = { kind: "image", url: "https://ik.imagekit.io/x/listings/a/1.jpg", role: "screenshot" };
    expect(removeNote(shot, detail(shot, { mockup }), true)).toBe(library);
    expect(removeNote(shot, undefined, true)).toMatch(/from Listing while the listing still has this image/);
    expect(removeNote({ kind: "video", url: "https://r2/v.mp4", role: "preview" }, undefined, true)).toMatch(/from Listing while the listing still has this video/);
    // Studio videos: uploads, scene videos and reels, or any file under /social/ on R2.
    expect(removeNote({ kind: "video", url: "https://r2/v.mp4", role: "video" }, undefined, true)).toBe(library);
    expect(removeNote({ kind: "video", url: "https://r2/v.mp4", role: "mockup" }, undefined, false)).toBe(library);
    expect(removeNote({ kind: "video", url: "https://r2/v.mp4", role: "reel" }, undefined, false)).toBe(library);
    expect(removeNote({ kind: "video", url: "https://pub.r2.dev/social/uploads/a-video-0123456789.mp4" }, undefined, false)).toBe(library);
    expect(removeNote({ kind: "video", url: "https://cdn.example/v.mp4" }, undefined, false)).toBe("It leaves this post. You can't add this video back here.");
    expect(removeNote({ kind: "image", url: "https://cdn.example/a.jpg" }, undefined, false)).toBe("It leaves this post. You can't add this image back here.");
    // Without a listing there is no Listing tab to add a screenshot back from.
    expect(removeNote(shot, undefined, false)).toBe("It leaves this post. You can't add this image back here.");
  });

  it("an upload is picked, not saved: the Add / Replace button saves it", () => {
    const sheet = readFileSync("components/studio/queue/PickSheet.tsx", "utf8");
    const upload = sheet.slice(sheet.indexOf("async function upload"), sheet.indexOf("const sources"));
    expect(upload).not.toMatch(/save\(/);
    expect(upload).toMatch(/setChosen/);
    expect(sheet).not.toMatch(/source === "device" \? null/);
    // Every tile is named (videos and pictures alike).
    expect(sheet).toMatch(/aria-label=\{describe\(p\)\}/);
  });
});
