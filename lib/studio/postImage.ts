// Post pictures made in the Studio's Create: the shapes a picture can have,
// the award badge on it, and the finished JPEG.
//
// A picture is a screenshot in a licensed photo-mockup scene (lib/mockup,
// drawn with WebGL from the scenes on this computer) or the image as it is,
// with the site's award badge drawn on top when one is chosen. The badge is
// the storefront's own badge art for that award (/badge/<slug>/png), so the
// post shows exactly the badge the site holds. Only the flattened JPEG is
// uploaded.

import type { MockupBadge, MockupFormat } from "@/convex/lib/mockup";
import { parseAnyBadge } from "./badges";
import { ZOOM_MAX, ZOOM_OUT_MIN, createMockupRenderer, drawMockup, type MockupLayers, type MockupView } from "@/lib/mockup/compose";
import { drawFramed } from "@/lib/mockup/framed";
import { STOREFRONT_URL } from "@/lib/storefront";

export type { MockupBadge, MockupFormat };

/**
 * The shapes a scene can be rendered in, with the size of the finished
 * picture, where each one works best (`where`, shown on the shape) and, for
 * the shape a network does best with, `best`.
 */
export const SHAPES: Record<MockupFormat, { label: string; ratio: string; width: number; height: number; where: string; best?: string; hint: string }> = {
  portrait: {
    label: "Portrait",
    ratio: "4:5",
    width: 1440,
    height: 1800,
    where: "Instagram · Facebook · LinkedIn",
    best: "Best for feed and LinkedIn",
    hint: "Takes the most room in the Instagram, Facebook and LinkedIn feeds, pictures and videos alike",
  },
  square: { label: "Square", ratio: "1:1", width: 1440, height: 1440, where: "Every network", hint: "Works on every network and in every carousel" },
  vertical: {
    label: "Vertical",
    ratio: "9:16",
    width: 1080,
    height: 1920,
    where: "Reels · TikTok · Shorts",
    best: "Best for videos",
    hint: "Full screen on a phone: Instagram Reels, TikTok, YouTube Shorts and LinkedIn video. Instagram shows a 9:16 picture in the feed padded to 4:5, so use it for videos and downloads",
  },
  wide: { label: "Wide", ratio: "16:9", width: 1920, height: 1080, where: "YouTube · X · websites", hint: "Keeps laptop and stage scenes whole: YouTube, X and websites" },
  story: { label: "Story", ratio: "9:16", width: 1080, height: 1920, where: "Instagram · Facebook stories", hint: "Instagram and Facebook stories" },
};

/** The size of a video drawn in a scene, per shape (the networks' own video sizes). */
export const VIDEO_SIZES: Record<MockupFormat, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  wide: { width: 1920, height: 1080 },
  story: { width: 1080, height: 1920 },
  vertical: { width: 1080, height: 1920 },
};

/** Shapes for a feed post, in the order they are offered (a story is always 9:16). */
export const FEED_SHAPES: MockupFormat[] = ["portrait", "square", "vertical", "wide"];

export const BADGE_SIZE_MIN = 0.1;
export const BADGE_SIZE_MAX = 0.6;
/** The tall spine is narrow, so it may go smaller than the seal and the tag. */
export const SPINE_SIZE_MIN = 0.04;

/** The smallest width share a badge of this art may have. */
export function badgeSizeMin(shape?: MockupBadge["shape"]) {
  return shape === "spine" ? SPINE_SIZE_MIN : BADGE_SIZE_MIN;
}

/** A new badge for an award: the round seal, bottom left. */
export function defaultBadge(award: string, theme: MockupBadge["theme"] = "light"): MockupBadge {
  return { award, shape: "seal", theme, corner: "bl", size: 0.24 };
}

/**
 * The badge art's address (a PNG at three times its size). A real award's
 * badge comes from the storefront (readable from any origin, gone when the
 * award is revoked); any other badge ("any:<TIER>:<value>", lib/studio/badges.ts)
 * is drawn by the Studio itself, for admins only.
 */
export function badgeUrl(badge: Pick<MockupBadge, "award" | "shape" | "theme">) {
  const look = `shape=${badge.shape}&theme=${badge.theme}`;
  if (parseAnyBadge(badge.award)) return `/api/studio/badge?ref=${encodeURIComponent(badge.award)}&${look}`;
  return `${STOREFRONT_URL}/badge/${encodeURIComponent(badge.award)}/png?${look}`;
}

/**
 * Where the badge sits on a width x height picture, in px: its width is
 * `size` of the picture's width (from `badgeSizeMin` for its art up to
 * BADGE_SIZE_MAX, kept inside the picture), its height follows
 * the art's own shape (`aspect` = width / height). It goes in a corner or in
 * the middle of the left or right edge. A seal or tag keeps a margin of 4.5%
 * of the picture's shorter side; the spine is a tab, so it sits flush against
 * the edges.
 */
export function badgeBox(width: number, height: number, badge: Pick<MockupBadge, "corner" | "size"> & { shape?: MockupBadge["shape"] }, aspect: number) {
  const margin = badge.shape === "spine" ? 0 : Math.round(Math.min(width, height) * 0.045);
  const size = Math.min(BADGE_SIZE_MAX, Math.max(badgeSizeMin(badge.shape), badge.size));
  const shape = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  let w = Math.round(width * size);
  let h = Math.round(w / shape);
  const maxH = height - margin * 2;
  if (h > maxH) {
    h = maxH;
    w = Math.round(h * shape);
  }
  const left = badge.corner === "tl" || badge.corner === "ml" || badge.corner === "bl";
  const x = left ? margin : width - margin - w;
  const y =
    badge.corner === "tl" || badge.corner === "tr" ? margin : badge.corner === "ml" || badge.corner === "mr" ? Math.round((height - h) / 2) : height - margin - h;
  return { x, y, w, h };
}

const badges = new Map<string, Promise<ImageBitmap>>();

/** The badge art, decoded (kept for the page's life; a failed load is tried again next time). */
export function loadBadge(badge: Pick<MockupBadge, "award" | "shape" | "theme">): Promise<ImageBitmap> {
  const url = badgeUrl(badge);
  let hit = badges.get(url);
  if (!hit) {
    hit = (async () => {
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error(res.status === 404 ? "That award has no badge on the site (it may have been revoked)." : `The badge could not be loaded (HTTP ${res.status}).`);
      return await createImageBitmap(await res.blob());
    })();
    badges.set(url, hit);
    hit.catch(() => badges.delete(url));
  }
  return hit;
}

function toJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export the picture."))), "image/jpeg", quality));
}

export async function drawBadge(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, width: number, height: number, badge: MockupBadge) {
  const art = await loadBadge(badge);
  const box = badgeBox(width, height, badge, art.width / art.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(art, box.x, box.y, box.w, box.h);
}

/**
 * A screenshot in a scene, in a shape, with the badge when there is one: the
 * finished JPEG. `backdrop`: the picture view.bgImage names, decoded.
 */
export async function renderScenePicture(
  layers: MockupLayers,
  shot: TexImageSource,
  view: MockupView,
  format: MockupFormat,
  badge: MockupBadge | null,
  backdrop: ImageBitmap | null = null,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { width, height } = SHAPES[format];
  const gl = document.createElement("canvas");
  const renderer = createMockupRenderer(gl);
  try {
    renderer.setScene(layers);
    renderer.setShot(shot);
    renderer.setBackdrop(view.bgImage ? backdrop : null);
    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const g = out.getContext("2d");
    if (!g) throw new Error("This browser can't finish the picture.");
    drawMockup(renderer, gl, g, width, height, view);
    if (badge) await drawBadge(g, width, height, badge);
    return { blob: await toJpeg(out), width, height };
  } finally {
    renderer.dispose();
    renderer.release();
  }
}

/** The longest side of a plain image that gets a badge (it is redrawn as a JPEG). */
const BADGED_MAX_SIDE = 2560;

/** An image as it is, with the badge drawn on it: the finished JPEG. */
export async function renderBadgedPicture(image: ImageBitmap, badge: MockupBadge): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, BADGED_MAX_SIDE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const g = out.getContext("2d");
  if (!g) throw new Error("This browser can't finish the picture.");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.imageSmoothingQuality = "high";
  g.drawImage(image, 0, 0, width, height);
  await drawBadge(g, width, height, badge);
  return { blob: await toJpeg(out), width, height };
}

/**
 * A picture without a scene, set whole in the middle of a background picture
 * in a shape (lib/mockup/framed.ts), with the badge when there is one: the
 * finished JPEG.
 */
export async function renderFramedPicture(
  image: ImageBitmap,
  backdrop: ImageBitmap,
  scale: number,
  format: MockupFormat,
  badge: MockupBadge | null,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { width, height } = SHAPES[format];
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const g = out.getContext("2d");
  if (!g) throw new Error("This browser can't finish the picture.");
  drawFramed(g, width, height, backdrop, image, scale);
  if (badge) await drawBadge(g, width, height, badge);
  return { blob: await toJpeg(out), width, height };
}

/** How far a scene can be zoomed out: below 1 only where its flat background reaches every edge of the photo. */
export { ZOOM_MAX, ZOOM_OUT_MIN };
export function minZoom(extend: boolean | undefined) {
  return extend ? ZOOM_OUT_MIN : 1;
}

/**
 * A scene framed for a shape, around its screen: the screen (the device's
 * or poster's face) takes about `fill` of the picture's width or height,
 * whichever is reached first, and sits in the middle. A scene that can't be
 * zoomed out covers the picture at least (zoom 1), panned to the screen.
 */
export function frameScene(
  recipe: { stage: [number, number]; quad: number[]; extend?: boolean },
  width: number,
  height: number,
  fill = 0.58,
): { zoom: number; panX: number; panY: number } {
  const [sw, sh] = recipe.stage;
  const xs = recipe.quad.filter((_, i) => i % 2 === 0);
  const ys = recipe.quad.filter((_, i) => i % 2 === 1);
  const qw = Math.max(1, Math.max(...xs) - Math.min(...xs));
  const qh = Math.max(1, Math.max(...ys) - Math.min(...ys));
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const cover = Math.max(width / sw, height / sh);
  const wanted = Math.min((fill * width) / qw, (fill * height) / qh);
  const zoom = Math.min(ZOOM_MAX, Math.max(minZoom(recipe.extend), wanted / cover));
  const scale = cover * zoom;
  // tx = (width - sw * scale) * panX puts scene x at tx + x * scale: the screen's centre goes to the middle.
  const pan = (out: number, stage: number, centre: number) => {
    const free = out - stage * scale;
    if (Math.abs(free) < 1) return 0.5;
    return Math.min(1, Math.max(0, (out / 2 - centre * scale) / free));
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  return { zoom: round(zoom), panX: round(pan(width, sw, cx)), panY: round(pan(height, sh, cy)) };
}
