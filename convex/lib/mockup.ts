import { v, type Infer } from "convex/values";

/** A post picture's shape (Studio). "vertical" is a 9:16 feed post (Reels, TikTok, Shorts); "story" a 9:16 story. A listing cover has none: it is always 16:9. */
export const vMockupFormat = v.union(v.literal("portrait"), v.literal("square"), v.literal("story"), v.literal("wide"), v.literal("vertical"));

/** The award badge drawn on a post picture (Studio): the storefront's badge art for that award. */
export const vMockupBadge = v.object({
  /** Award slug (the storefront serves its art at /badge/<slug>/png). */
  award: v.string(),
  /** The round seal, the horizontal tag or the tall spine (in its award's own colour: `theme` doesn't change it). */
  shape: v.union(v.literal("seal"), v.literal("tag"), v.literal("spine")),
  theme: v.union(v.literal("light"), v.literal("dark")),
  /** Where it sits: a corner, or the middle of the left or right edge ("ml", "mr"). */
  corner: v.union(v.literal("tl"), v.literal("tr"), v.literal("bl"), v.literal("br"), v.literal("ml"), v.literal("mr")),
  /** The badge's width as a share of the picture's width (the Studio offers 0.1 to 0.6; the narrow spine from 0.04). */
  size: v.number(),
});

/**
 * How a mockup was made in the Cover tool (the admin's listing covers and
 * preview videos, components/admin/MockupStudio.tsx, and the Studio's post
 * pictures and videos, components/studio/create): which licensed scene, and
 * how the screenshot or video was framed in it. Stored on the mockup's
 * `media` row (with `mockupOf`, the original) so it can be opened and changed
 * again, or put back.
 */
export const vMockup = v.object({
  /** Scene id in the local mockup library, e.g. "laptop-float". */
  scene: v.string(),
  /** Framing of the scene in the 16:9 cover: 1 = the whole scene height, more = closer. */
  zoom: v.number(),
  /** 0..1: which part of the scene the frame shows, left to right and top to bottom. */
  panX: v.number(),
  panY: v.number(),
  /** 0..1: where the screenshot sits inside the screen (CSS object-position). */
  focusX: v.number(),
  focusY: v.number(),
  /** Stage screens: their light on the room. */
  spill: v.boolean(),
  /** "width": edge to edge, the page cut at the bottom; "fill": covers the screen (older mockups). */
  fit: v.optional(v.union(v.literal("width"), v.literal("fill"))),
  /** Background colour "#rrggbb", for scenes that have one. Absent: the scene's own colour. */
  bg: v.optional(v.string()),
  /** A picture (its URL) as the background instead of the colour, for scenes that have one (Studio). Absent: the colour. */
  bgImage: v.optional(v.string()),
  /** Colour of the scene's coloured object (device, poster stand), "#rrggbb". Absent: its own colour. */
  tint: v.optional(v.string()),
  /** Colour of the screen's edge (bezel) on device scenes, "#rrggbb". Absent: its own colour. */
  bezel: v.optional(v.string()),
  /** Post pictures and videos: the shape it was rendered in. Absent: a 16:9 listing cover or preview video. */
  format: v.optional(vMockupFormat),
  /** Post pictures: the award badge on it. */
  badge: v.optional(vMockupBadge),
});

export type MockupFormat = Infer<typeof vMockupFormat>;
export type MockupBadge = Infer<typeof vMockupBadge>;
