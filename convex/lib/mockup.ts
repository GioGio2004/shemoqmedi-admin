import { v } from "convex/values";

/**
 * How a mockup cover was made in the admin Cover tool (components/admin/
 * MockupStudio.tsx): which licensed scene, and how the screenshot was framed
 * in it. Stored on the mockup's `media` row (with `mockupOf`, the original
 * screenshot) so the image can be opened and changed again, or put back.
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
  /** Colour of the scene's coloured object (device, poster stand), "#rrggbb". Absent: its own colour. */
  tint: v.optional(v.string()),
});
