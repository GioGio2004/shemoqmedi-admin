// How the APIs describe media rows: their role (from where they were stored),
// folder, size and, for a Studio mockup, what it was made from. Shared by the
// MCP tools (mcp.ts list_media, find_reel, get_post) and the Studio's queries
// (media.ts recentSocial / library / libraryByIds, social.ts get).

import { v, type Infer } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { MEDIA_ROLES, type MediaRole } from "../../lib/mediaRoles";
import { mediaUrl, rowUrl } from "./media";
import { vMockup } from "./mockup";

export const mediaRole = v.union(...MEDIA_ROLES.map((r) => v.literal(r)));

/**
 * What a media row is, from where it was stored:
 *   /social/graphics/…               graphic   (Studio mockups and uploads; older renders)
 *   /social/carousels/<label>-<id>/  carousel  (older carousel slides)
 *   /social/<slug>/<slug>-reel-….mp4 reel      (a reel uploaded for a listing, R2)
 *   /listings/<slug>/…               screenshot (image) or preview (video)
 */
export function roleOf(row: Pick<Doc<"media">, "filePath" | "kind">): MediaRole {
  const path = row.filePath;
  if (path.startsWith("/social/graphics/")) return "graphic";
  if (path.startsWith("/social/carousels/")) return "carousel";
  if (/^\/social\/[a-z0-9-]+\/[a-z0-9_-]*-reel-[a-z0-9_-]+\.mp4$/.test(path) && row.kind === "video") return "reel";
  if (path.startsWith("/listings/")) return row.kind === "video" ? "preview" : "screenshot";
  return "other";
}

/** The folder of a file path ("/social/graphics/a.jpg" → "/social/graphics"). */
export function folderOf(filePath: string) {
  const cut = filePath.lastIndexOf("/");
  return cut > 0 ? filePath.slice(0, cut) : "/";
}

export const mediaEntry = v.object({
  id: v.id("media"),
  kind: v.union(v.literal("image"), v.literal("video")),
  role: mediaRole,
  url: v.string(),
  folder: v.string(),
  contentType: v.string(),
  size: v.number(),
  width: v.union(v.number(), v.null()),
  height: v.union(v.number(), v.null()),
  createdAt: v.number(),
});

export function mediaEntryOf(row: Doc<"media">) {
  return {
    id: row._id,
    kind: row.kind,
    role: roleOf(row),
    url: rowUrl(row),
    folder: folderOf(row.filePath),
    contentType: row.contentType,
    size: row.size,
    width: row.width ?? null,
    height: row.height ?? null,
    createdAt: row.createdAt,
  };
}

/** How a Studio post image was made from its source (the Cover tool's scene and framing), or null for any other file. */
export const mediaMockupView = v.union(v.object({ sourceUrl: v.union(v.string(), v.null()), settings: vMockup }), v.null());

/** What the APIs say about one URL: its media row's id and size, and its mockup recipe (all null for a file we don't hold). */
export const mediaDetail = v.object({
  url: v.string(),
  mediaId: v.union(v.id("media"), v.null()),
  kind: v.union(v.literal("image"), v.literal("video"), v.null()),
  width: v.union(v.number(), v.null()),
  height: v.union(v.number(), v.null()),
  durationSec: v.union(v.number(), v.null()),
  mockup: mediaMockupView,
});
export type MediaDetail = Infer<typeof mediaDetail>;

/** A media entry that says whether it is a mockup (its source and settings). */
export const mediaEntryWithMockup = v.object({ ...mediaEntry.fields, mockup: mediaMockupView });

/** A row's mockup recipe as the APIs return it. */
export async function mockupViewOf(ctx: QueryCtx, row: Doc<"media">) {
  if (!row.mockupOf || !row.mockup) return null;
  return { sourceUrl: await mediaUrl(ctx, row.mockupOf), settings: row.mockup };
}

// ─────────────────────────────────────────────────────────────────────────────
// The Studio's library: everything Giorgi uploaded or made, to use again
// ─────────────────────────────────────────────────────────────────────────────

export type LibraryKind = "image" | "video";

/** How many items media.library returns when asked for none, and the most it returns. */
export const LIBRARY_LIMIT_DEFAULT = 60;
export const LIBRARY_LIMIT_MAX = 200;

/** The largest video a post can carry (an MP4; Instagram and Facebook fetch it from R2). Also lib/studio/postVideo.ts POST_VIDEO_MAX_BYTES. */
export const SOCIAL_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Whether a media row is in the Studio's library (media.library,
 * libraryByIds): a valid picture in /social/graphics (device uploads,
 * pictures made in a scene, older renders) or /social/carousels (older
 * slides), or a valid video under /social/ that a post can carry: an MP4 of
 * SOCIAL_VIDEO_MAX_BYTES or less (device uploads, videos made in a scene,
 * reels; not the removed reel editor's MOV / WebM or oversized clips). A
 * mockup's source stays in: it is the original upload. Listing screenshots
 * and preview videos never are. With `kind`, only that kind.
 */
export function isLibraryRow(row: Pick<Doc<"media">, "filePath" | "kind" | "invalid" | "contentType" | "size">, kind?: LibraryKind) {
  if (row.invalid) return false;
  if (kind && row.kind !== kind) return false;
  if (row.kind === "video") return row.filePath.startsWith("/social/") && row.contentType === "video/mp4" && row.size <= SOCIAL_VIDEO_MAX_BYTES;
  const role = roleOf(row);
  return role === "graphic" || role === "carousel";
}

/** media.library's limit: a whole number from 1 to LIBRARY_LIMIT_MAX (LIBRARY_LIMIT_DEFAULT when absent or not a number). */
export function libraryLimit(limit: number | undefined) {
  if (limit === undefined || !Number.isFinite(limit)) return LIBRARY_LIMIT_DEFAULT;
  return Math.min(Math.max(Math.floor(limit), 1), LIBRARY_LIMIT_MAX);
}

/** One library item: the media entry, a video's length (null when unknown or a picture) and its scene recipe (null when not made in a scene). */
export const libraryItem = v.object({ ...mediaEntry.fields, durationSec: v.union(v.number(), v.null()), mockup: mediaMockupView });
export type LibraryItemView = Infer<typeof libraryItem>;

/** A media row as a library item. */
export async function libraryItemOf(ctx: QueryCtx, row: Doc<"media">): Promise<LibraryItemView> {
  return { ...mediaEntryOf(row), durationSec: row.durationSec ?? null, mockup: await mockupViewOf(ctx, row) };
}

/** The media row behind a URL: a valid one first, one with a mockup recipe first among those. */
export async function rowByUrl(ctx: QueryCtx, url: string) {
  const rows = (await ctx.db
    .query("media")
    .withIndex("by_url", (q) => q.eq("url", url))
    .take(10)).filter((r) => !r.invalid);
  return rows.find((r) => r.mockup) ?? rows[0] ?? null;
}

/** Id, size and mockup recipe of each URL, in order (nulls for a URL we don't hold: an outside link, an older Convex file). */
export async function mediaDetails(ctx: QueryCtx, urls: readonly string[]): Promise<MediaDetail[]> {
  return await Promise.all(
    urls.map(async (url) => {
      const row = await rowByUrl(ctx, url);
      return {
        url,
        mediaId: row?._id ?? null,
        kind: row?.kind ?? null,
        width: row?.width ?? null,
        height: row?.height ?? null,
        durationSec: row?.durationSec ?? null,
        mockup: row ? await mockupViewOf(ctx, row) : null,
      };
    }),
  );
}
