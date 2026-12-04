import { ConvexError, v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireAdmin, requireUser } from "./authHelpers";
import { LIMITS, isCategory } from "./lib/taxonomy";
import { jurorImageBase, listingImageBase } from "./lib/imageNames";
import { assertMedia, fail, slugify } from "./lib/listingHelpers";
import { cleanDuration, deleteMedia, isAdminUser, mediaUrl, vMediaId, type MediaActor, type MediaId } from "./lib/media";
import { R2_LISTING_KEY, R2_SOCIAL_KEY, deleteObject, headObject, presignPut, r2Configured, r2PublicUrl } from "./lib/r2";
import { vMockup } from "./lib/mockup";
import { UPLOAD_V2_URL, safeSegment, signUploadParams, uploadChecks } from "./lib/imagekitSign";
import { SOCIAL_VIDEO_MAX_BYTES, isLibraryRow, libraryItem, libraryItemOf, libraryLimit, mediaEntryOf, mediaEntryWithMockup, mockupViewOf, roleOf, rowByUrl } from "./lib/mediaEntry";

// Media pipeline. Screenshots go to ImageKit, preview videos to Cloudflare R2.
//
// ImageKit re-encodes every new video it delivers (once per browser
// format), which burns the free plan's 500 video processing units in a few
// uploads. R2 serves the file exactly as uploaded, so videos are compressed
// in the browser first (lib/videoUpload.ts) and stored on R2 (lib/r2.ts):
// videoUploadUrl → browser PUT → registerVideo → verifyVideo.
//
// ImageKit (screenshots):
//
//   1. The browser converts screenshots to WebP and names files for SEO
//      (lib/imagekitUpload.ts in both apps).
//   2. uploadAuth signs a direct browser → ImageKit upload (the private key
//      never leaves Convex).
//   3. register records the uploaded file and returns an Id<"media"> that
//      listing mutations accept exactly like a Convex storage id.
//   4. verify re-checks the file with ImageKit's API; a file that is not
//      what the browser claimed is deleted and flagged invalid.
//
// Convex env (dev and prod): IMAGEKIT_PRIVATE_KEY, IMAGEKIT_PUBLIC_KEY,
// IMAGEKIT_URL_ENDPOINT (e.g. https://ik.imagekit.io/shemoqmedi).

export const IMAGE_TYPES = ["image/webp", "image/png", "image/jpeg"];
const VIDEO_TYPES = ["video/mp4", "video/webm"];

function env(name: "IMAGEKIT_PRIVATE_KEY" | "IMAGEKIT_PUBLIC_KEY" | "IMAGEKIT_URL_ENDPOINT") {
  const value = process.env[name];
  if (!value) throw new ConvexError("Image uploads are not configured yet. Please try again later.");
  return value.replace(/\/+$/, "");
}

function authHeader() {
  return `Basic ${btoa(`${env("IMAGEKIT_PRIVATE_KEY")}:`)}`;
}


/** The largest preview video a user may store: 1080p (40 MB) for admins, 720p (15 MB) for everyone else. */
function videoCapFor(user: Pick<Doc<"users">, "role">) {
  return user.role === "admin" || user.role === "super_admin" ? LIMITS.videoBytesAdmin : LIMITS.videoBytes;
}

function checkLimits(kind: "image" | "video", contentType: string, size: number, videoCap: number = LIMITS.videoBytes) {
  if (kind === "image") {
    if (!IMAGE_TYPES.includes(contentType) || size > LIMITS.imageBytes) {
      throw new ConvexError("Screenshots must be images of 5 MB or less.");
    }
  } else if (!VIDEO_TYPES.includes(contentType) || size > videoCap) {
    throw new ConvexError(`The preview video must be an MP4 or WebM of ${Math.round(videoCap / 1024 / 1024)} MB or less.`);
  }
}

export const vUploadAuth = v.object({
  token: v.string(),
  uploadUrl: v.string(),
  params: v.object({
    fileName: v.string(),
    folder: v.string(),
    useUniqueFileName: v.literal("true"),
    overwriteFile: v.literal("false"),
    tags: v.string(),
    checks: v.string(),
  }),
});

const EXTENSIONS: Record<string, string> = { "image/webp": "webp", "image/png": "png", "image/jpeg": "jpg" };

/**
 * A v2 signed upload (lib/imagekitSign.ts): the folder, file name, no
 * overwrite and the size/type checks are inside the signature, so the
 * browser can only send the bytes (audit C-02).
 */
export async function signUpload(args: { fileName: string; folder: string; tags: string; types: readonly string[] }) {
  const { token, params } = await signUploadParams(
    { fileName: args.fileName, folder: args.folder, tags: args.tags, checks: uploadChecks(LIMITS.imageBytes, args.types) },
    { privateKey: env("IMAGEKIT_PRIVATE_KEY"), publicKey: env("IMAGEKIT_PUBLIC_KEY") },
  );
  return { token, params, uploadUrl: UPLOAD_V2_URL };
}

/**
 * The file name and folder a listing screenshot gets (lib/imageNames.ts):
 * /listings/<site>/<site>-<category>-<label>-shemoqmedi-space.<ext>. A juror
 * photo (site "jury-<name>", label "avatar", from the admin Jury page) is
 * /listings/jury-<name>/<name>-juror-shemoqmedi-space.<ext>.
 */
export function listingUploadTarget(site: string, label: string, contentType: string, category?: string | null) {
  const ext = EXTENSIONS[contentType];
  if (!ext) throw new ConvexError("Screenshots must be WebP, PNG or JPEG images.");
  const slug = safeSegment(site, "site");
  const juror = slug.startsWith("jury-") && safeSegment(label, "image") === "avatar";
  const base = juror ? jurorImageBase(slug.slice("jury-".length)) : listingImageBase(slug, category, label);
  return { fileName: `${base}.${ext}`, folder: `/listings/${slug}`, tags: `listing,${slug},image` };
}

/** The category of the listing at /sites/<slug>, for upload names; null for a site not listed yet. */
export const categoryForSite = internalQuery({
  args: { slug: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { slug }) => {
    const listing = await ctx.db
      .query("listings")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .first();
    return listing?.category ?? null;
  },
});

/**
 * Signed parameters for one direct browser → ImageKit screenshot upload (valid
 * 10 minutes). `category` names the file for a site that isn't listed yet (the
 * submit form); otherwise the listing's own category is used.
 */
export const uploadAuth = action({
  args: { site: v.string(), label: v.string(), contentType: v.string(), category: v.optional(v.string()) },
  returns: vUploadAuth,
  handler: async (ctx, { site, label, contentType, category }): Promise<typeof vUploadAuth.type> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Please log in to upload.");
    await ctx.runMutation(internal.rateLimits.hit, { name: "imageUpload" });
    const known: string | null = category && isCategory(category)
      ? category
      : await ctx.runQuery(internal.media.categoryForSite, { slug: safeSegment(site, "site") });
    return await signUpload({ ...listingUploadTarget(site, label, contentType, known), types: IMAGE_TYPES });
  },
});

/**
 * Registering a file that already has a row hands back that row only to the
 * user who uploaded it (or an admin). Anyone else gets an error, not the id:
 * the id is what listing mutations attach, and withdrawing a listing deletes
 * its files, so someone else's id would let a stranger delete them (audit
 * C-01). No second row is made either, since deleting it would delete the
 * same ImageKit / R2 file.
 */
function reuseOwn(existing: Doc<"media">, user: Doc<"users">) {
  if (existing.uploadedBy === user._id || isAdminUser(user)) return existing._id;
  throw new ConvexError("That upload did not come from this site. Please upload it again.");
}

/** Record a finished ImageKit upload (screenshots only); returns the id listing mutations take. */
export const register = mutation({
  args: {
    fileId: v.string(),
    url: v.string(),
    filePath: v.string(),
    kind: v.union(v.literal("image"), v.literal("video")),
    contentType: v.string(),
    size: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
  },
  returns: v.id("media"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const endpoint = env("IMAGEKIT_URL_ENDPOINT");
    // Only files in our own account and folder (no hot-linking any URL).
    if (!args.url.startsWith(`${endpoint}/listings/`) || !args.filePath.startsWith("/listings/")) {
      throw new ConvexError("That upload did not come from this site. Please upload it again.");
    }
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.fileId)) throw new ConvexError("Invalid upload.");
    // Videos go to R2 (videoUploadUrl): an ImageKit video costs processing units.
    if (args.kind === "video") throw new ConvexError("Videos now upload a different way. Reload the page and try again.");
    checkLimits(args.kind, args.contentType, args.size);
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", args.fileId))
      .first();
    if (existing) return reuseOwn(existing, user);
    const id = await ctx.db.insert("media", {
      ...args,
      uploadedBy: user._id,
      createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.media.verify, { id, fileId: args.fileId, kind: args.kind });
    return id;
  },
});

/** Where the Studio's post pictures live on ImageKit (socialUploadAuth signs uploads there). */
export const SOCIAL_FOLDER = "/social/graphics/";

/**
 * Admin: signed parameters for the browser to upload a post picture straight
 * to ImageKit (/social/graphics): a mockup the Studio rendered or an image
 * picked from the device. registerSocial then records it. The private key
 * never leaves Convex.
 */
export const socialUploadAuth = action({
  args: { name: v.string(), contentType: v.union(v.literal("image/jpeg"), v.literal("image/png")) },
  returns: vUploadAuth,
  handler: async (ctx, { name, contentType }) => {
    await ctx.runQuery(internal.users.assertAdmin, {});
    const ext = contentType === "image/png" ? "png" : "jpg";
    return await signUpload({
      fileName: `shemoqmedi-post-${safeSegment(name, "post")}.${ext}`,
      folder: SOCIAL_FOLDER.replace(/\/$/, ""),
      tags: "social,upload",
      types: ["image/jpeg", "image/png"],
    });
  },
});

/** The largest post picture: 4096 px wide, and tall enough for a full-page screenshot kept as a mockup's source. */
export const SOCIAL_MAX_WIDTH = 4096;
export const SOCIAL_MAX_HEIGHT = 8192;

/**
 * Admin: record a post picture the Studio uploaded straight to ImageKit
 * (socialUploadAuth → browser upload to /social/graphics): an image from the
 * device, or a mockup the browser rendered, with `source` (the URL of the
 * screenshot it was made from) and `mockup` (the scene, framing, shape and
 * badge) so it can be opened and changed again. The recipe is kept only when
 * we hold the source (a listing screenshot, a Studio upload): a mockup of an
 * outside image is stored like any other picture. Only JPEG or PNG files of 5 MB or less in
 * that folder of our own account; verified against ImageKit afterwards like
 * any other upload. Registering the same file again returns its id.
 */
export const registerSocial = mutation({
  args: {
    url: v.string(),
    fileId: v.string(),
    filePath: v.string(),
    size: v.number(),
    width: v.number(),
    height: v.number(),
    contentType: v.string(),
    source: v.optional(v.string()),
    mockup: v.optional(vMockup),
  },
  returns: v.id("media"),
  handler: async (ctx, { source, mockup, ...args }) => {
    const user = await requireAdmin(ctx);
    const endpoint = env("IMAGEKIT_URL_ENDPOINT");
    if (!args.url.startsWith(`${endpoint}${SOCIAL_FOLDER}`) || !args.filePath.startsWith(SOCIAL_FOLDER)) {
      throw new ConvexError("That file is not in the post pictures folder. Upload it again.");
    }
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.fileId)) throw new ConvexError("Invalid upload.");
    if (args.contentType !== "image/jpeg" && args.contentType !== "image/png") throw new ConvexError("Post pictures are JPEG or PNG files.");
    if (!(args.width > 0 && args.height > 0 && args.width <= SOCIAL_MAX_WIDTH && args.height <= SOCIAL_MAX_HEIGHT)) throw new ConvexError("Invalid image size.");
    checkLimits("image", args.contentType, args.size);
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", args.fileId))
      .first();
    if (existing) return existing._id;
    const sourceRow = source && mockup ? await rowByUrl(ctx, source) : null;
    const recipe = sourceRow && sourceRow.kind === "image" ? { mockupOf: sourceRow._id, mockup } : {};
    const id = await ctx.db.insert("media", { ...args, ...recipe, kind: "image", uploadedBy: user._id, createdAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.media.verify, { id, fileId: args.fileId, kind: "image", folder: SOCIAL_FOLDER });
    return id;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Post videos on R2 (the Studio's "Upload video")
// ─────────────────────────────────────────────────────────────────────────────

/** The largest video a post can carry (defined in lib/mediaEntry.ts, which the library's filter shares). */
export { SOCIAL_VIDEO_MAX_BYTES };
const SOCIAL_VIDEO_FOLDER = "social/uploads";

/** Admin: a presigned URL for one direct browser → R2 upload of a post video (an MP4 of 100 MB or less; valid 15 minutes). */
export const socialVideoUploadUrl = action({
  args: { name: v.string(), size: v.number() },
  returns: v.object({ uploadUrl: v.string(), key: v.string() }),
  handler: async (ctx, { name, size }) => {
    await ctx.runQuery(internal.users.assertAdmin, {});
    if (!r2Configured()) throw new ConvexError("Video uploads are not configured on this Convex deployment (R2).");
    if (!(size > 0) || size > SOCIAL_VIDEO_MAX_BYTES) throw new ConvexError("A post video must be an MP4 of 100 MB or less.");
    // Random suffix: keys cannot be guessed and a second upload never replaces the first.
    const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
    const key = `${SOCIAL_VIDEO_FOLDER}/${slugify(name, "video").slice(0, 60)}-video-${suffix}.mp4`;
    return { uploadUrl: await presignPut(key, 15 * 60, { contentType: "video/mp4", size }), key };
  },
});

/**
 * Admin: record an uploaded post video (its size and length, for the story
 * check); returns its id and public URL. A video the Studio put in a scene
 * also sends `source` (the URL of the video it was made from) and `mockup`
 * (the scene settings): kept when we hold that source video, so it can be
 * opened and changed again.
 */
export const registerSocialVideo = mutation({
  args: {
    key: v.string(),
    size: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    source: v.optional(v.string()),
    mockup: v.optional(vMockup),
  },
  returns: v.object({ mediaId: v.id("media"), url: v.string() }),
  handler: async (ctx, { key, size, width, height, durationSec, source, mockup }) => {
    const user = await requireAdmin(ctx);
    if (!R2_SOCIAL_KEY.test(key) || !key.startsWith(`${SOCIAL_VIDEO_FOLDER}/`) || !key.endsWith(".mp4")) throw new ConvexError("That is not a post video upload.");
    if (!(size > 0) || size > SOCIAL_VIDEO_MAX_BYTES) throw new ConvexError("A post video must be an MP4 of 100 MB or less.");
    const url = r2PublicUrl(key);
    if (!url) throw new ConvexError("Video uploads are not configured on this Convex deployment (R2).");
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", key))
      .first();
    if (existing) return { mediaId: existing._id, url };
    const sourceRow = source && mockup ? await rowByUrl(ctx, source) : null;
    const recipe = sourceRow && sourceRow.kind === "video" ? { mockupOf: sourceRow._id, mockup } : {};
    const mediaId = await ctx.db.insert("media", {
      store: "r2",
      fileId: key,
      url,
      filePath: `/${key}`,
      kind: "video",
      contentType: "video/mp4",
      size,
      width,
      height,
      durationSec: cleanDuration(durationSec),
      ...recipe,
      uploadedBy: user._id,
      createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.media.verifySocialVideo, { id: mediaId, key });
    return { mediaId, url };
  },
});

/** Double-check a registered post video against R2 (it exists, is an MP4, not oversized). */
export const verifySocialVideo = internalAction({
  args: { id: v.id("media"), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, key }) => {
    const file = await headObject(key); // throws (and retries) on R2 errors
    const ok = !!file && file.contentType.startsWith("video/mp4") && file.size > 0 && file.size <= SOCIAL_VIDEO_MAX_BYTES;
    if (!ok) {
      await ctx.runMutation(internal.media.markInvalid, { id });
      if (file) await deleteObject(key);
    }
    return null;
  },
});

/** Where team guide screenshots live on ImageKit: /guides/<guide-slug>/. */
export const GUIDES_FOLDER = "/guides/";

/** The file name and folder a guide screenshot gets: /guides/<guide>/<guide>-<label>.<ext>. */
export function guideUploadTarget(guide: string, label: string, contentType: string) {
  const ext = EXTENSIONS[contentType];
  if (!ext) throw new ConvexError("Screenshots must be WebP, PNG or JPEG images.");
  const slug = safeSegment(guide, "guide");
  return { fileName: `${slug}-${safeSegment(label, "screenshot", 40)}.${ext}`, folder: `${GUIDES_FOLDER}${slug}`, tags: `guide,${slug},image` };
}

/** Admin: signed parameters for one browser → ImageKit upload of a guide screenshot (valid 10 minutes). */
export const guideUploadAuth = action({
  args: { site: v.string(), label: v.string(), contentType: v.string() },
  returns: vUploadAuth,
  handler: async (ctx, { site, label, contentType }) => {
    await ctx.runQuery(internal.users.assertAdmin, {});
    await ctx.runMutation(internal.rateLimits.hit, { name: "imageUpload" });
    return await signUpload({ ...guideUploadTarget(site, label, contentType), types: IMAGE_TYPES });
  },
});

/** Admin: record a guide screenshot uploaded to /guides/ (then verified against ImageKit like any upload). */
export const registerGuide = mutation({
  args: {
    fileId: v.string(),
    url: v.string(),
    filePath: v.string(),
    kind: v.literal("image"),
    contentType: v.string(),
    size: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
  },
  returns: v.id("media"),
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx);
    const endpoint = env("IMAGEKIT_URL_ENDPOINT");
    if (!args.url.startsWith(`${endpoint}${GUIDES_FOLDER}`) || !args.filePath.startsWith(GUIDES_FOLDER)) {
      throw new ConvexError("That file is not in the guides folder. Upload it again.");
    }
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.fileId)) throw new ConvexError("Invalid upload.");
    checkLimits("image", args.contentType, args.size);
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", args.fileId))
      .first();
    if (existing) return existing._id;
    const id = await ctx.db.insert("media", { ...args, uploadedBy: user._id, createdAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.media.verify, { id, fileId: args.fileId, kind: "image", folder: GUIDES_FOLDER });
    return id;
  },
});

/** Double-check a registered file against ImageKit (real size, type, path; listings unless `folder` says otherwise). */
export const verify = internalAction({
  args: {
    id: v.id("media"),
    fileId: v.string(),
    kind: v.union(v.literal("image"), v.literal("video")),
    folder: v.optional(v.union(v.literal("/listings/"), v.literal(SOCIAL_FOLDER), v.literal(GUIDES_FOLDER))),
  },
  returns: v.null(),
  handler: async (ctx, { id, fileId, kind, folder = "/listings/" }) => {
    const res = await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}/details`, {
      headers: { Authorization: authHeader() },
    });
    if (res.status >= 500) throw new Error(`ImageKit details HTTP ${res.status}`);
    let ok = res.ok;
    if (ok) {
      const file = (await res.json()) as { size?: number; mime?: string; filePath?: string };
      try {
        checkLimits(kind, file.mime ?? "", file.size ?? Infinity);
        ok = (file.filePath ?? "").startsWith(folder);
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      await ctx.runMutation(internal.media.markInvalid, { id });
      if (res.ok) {
        await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}`, {
          method: "DELETE",
          headers: { Authorization: authHeader() },
        });
      }
    }
    return null;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Preview videos on R2
// ─────────────────────────────────────────────────────────────────────────────

/** A presigned URL for one direct browser → R2 video upload (valid 15 minutes). */
export const videoUploadUrl = action({
  args: { site: v.string(), label: v.string(), contentType: v.string(), size: v.number() },
  returns: v.object({ uploadUrl: v.string(), key: v.string() }),
  handler: async (ctx, { site, label, contentType, size }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Please log in to upload.");
    if (!r2Configured()) throw new ConvexError("Video uploads are not configured yet. Please try again later.");
    await ctx.runMutation(internal.rateLimits.hit, { name: "videoUpload" });
    checkLimits("video", contentType, size, await ctx.runQuery(internal.media.myVideoCap, {}));
    const slug = slugify(site);
    const ext = contentType === "video/webm" ? "webm" : "mp4";
    // Random suffix: a replaced video never reuses a cached URL, and keys cannot be guessed.
    const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
    const key = `listings/${slug}/${slug}-website-${slugify(label, "preview")}-${suffix}.${ext}`;
    return { uploadUrl: await presignPut(key, 15 * 60, { contentType, size }), key };
  },
});

/** The signed-in user's preview-video size limit (videoCapFor). */
export const myVideoCap = internalQuery({
  args: {},
  returns: v.number(),
  handler: async (ctx) => videoCapFor(await requireUser(ctx)),
});

/** Record a finished R2 video upload; returns the id listing mutations take. */
export const registerVideo = mutation({
  args: {
    key: v.string(),
    contentType: v.string(),
    size: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    durationSec: v.optional(v.number()),
  },
  returns: v.id("media"),
  handler: async (ctx, { key, contentType, size, width, height, durationSec }) => {
    const user = await requireUser(ctx);
    if (!R2_LISTING_KEY.test(key)) throw new ConvexError("That upload did not come from this site. Please upload it again.");
    const cap = videoCapFor(user);
    checkLimits("video", contentType, size, cap);
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", key))
      .first();
    if (existing) return reuseOwn(existing, user);
    const url = r2PublicUrl(key);
    if (!url) throw new ConvexError("Video uploads are not configured yet. Please try again later.");
    const id = await ctx.db.insert("media", {
      store: "r2",
      fileId: key,
      url,
      filePath: `/${key}`,
      kind: "video",
      contentType,
      size,
      width,
      height,
      durationSec: cleanDuration(durationSec),
      uploadedBy: user._id,
      createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.media.verifyVideo, { id, key, maxBytes: cap });
    return id;
  },
});

/** Double-check a registered video against R2 (it exists, real size and type). */
export const verifyVideo = internalAction({
  args: { id: v.id("media"), key: v.string(), maxBytes: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { id, key, maxBytes }) => {
    const file = await headObject(key); // throws (and retries) on R2 errors
    let ok = !!file;
    if (file) {
      try {
        checkLimits("video", file.contentType.split(";")[0].trim(), file.size, maxBytes ?? LIMITS.videoBytes);
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      await ctx.runMutation(internal.media.markInvalid, { id });
      if (file) await deleteObject(key);
    }
    return null;
  },
});

/** Delete videos from R2 (after a listing or its video is removed). */
export const deleteR2 = internalAction({
  args: { keys: v.array(v.string()) },
  returns: v.null(),
  handler: async (_ctx, { keys }) => {
    for (const key of keys) {
      try {
        await deleteObject(key);
      } catch (err) {
        console.error(String(err));
      }
    }
    return null;
  },
});

export const markInvalid = internalMutation({
  args: { id: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.patch(id, { invalid: true });
    return null;
  },
});

/** Delete files from ImageKit (after a listing or a screenshot is removed). */
export const deleteRemote = internalAction({
  args: { fileIds: v.array(v.string()) },
  returns: v.null(),
  handler: async (_ctx, { fileIds }) => {
    for (const fileId of fileIds) {
      const res = await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
        headers: { Authorization: authHeader() },
      });
      if (!res.ok && res.status !== 404) console.error(`ImageKit delete ${fileId}: HTTP ${res.status}`);
    }
    return null;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Moving older Convex-storage files to ImageKit (admin overview button).
// The browser downloads each old file, runs it through the same pipeline
// (WebP + SEO name + ImageKit), registers it, then calls adoptLegacy.
// ─────────────────────────────────────────────────────────────────────────────

const legacyItem = v.object({
  id: v.id("_storage"),
  role: v.union(v.literal("cover"), v.literal("screenshot"), v.literal("video")),
  /** 1 = cover, 2+ = extra screenshots (for the SEO file name). */
  position: v.number(),
  url: v.string(),
});

const legacyListing = v.object({
  listingId: v.id("listings"),
  slug: v.string(),
  title: v.string(),
  items: v.array(legacyItem),
});

/** Admin: every listing that still has files in Convex storage. */
export const legacyFiles = query({
  args: {},
  returns: v.array(legacyListing),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await collectLegacy(ctx);
  },
});

/** CLI (scripts/media-to-imagekit.mjs): same list, no user session. */
export const legacyFilesInternal = internalQuery({
  args: {},
  returns: v.array(legacyListing),
  handler: async (ctx) => collectLegacy(ctx),
});

async function collectLegacy(ctx: QueryCtx) {
    const listings = await ctx.db.query("listings").take(1000);
    const out = [];
    for (const l of listings) {
      const slots: { id: typeof l.coverId; role: "cover" | "screenshot" | "video"; position: number }[] = [
        { id: l.coverId, role: "cover", position: 1 },
        ...(l.galleryIds ?? []).map((id, i) => ({ id, role: "screenshot" as const, position: i + 2 })),
        ...(l.videoId ? [{ id: l.videoId, role: "video" as const, position: 0 }] : []),
      ];
      const items = [];
      for (const slot of slots) {
        const storageId = ctx.db.system.normalizeId("_storage", slot.id);
        if (!storageId) continue;
        const url = await mediaUrl(ctx, storageId);
        if (url) items.push({ id: storageId, role: slot.role, position: slot.position, url });
      }
      if (items.length) out.push({ listingId: l._id, slug: l.slug, title: l.title, items });
    }
    return out;
}

/** Put `to` wherever `from` sits on a listing (cover, gallery or video), checking its type. */
async function swapOnListing(ctx: MutationCtx, listing: Doc<"listings">, from: MediaId, to: MediaId, by: MediaActor) {
  if (listing.coverId === from) {
    await assertMedia(ctx, to, "Cover screenshot", "image", by);
    await ctx.db.patch(listing._id, { coverId: to, updatedAt: Date.now() });
  } else if (listing.galleryIds?.includes(from)) {
    await assertMedia(ctx, to, "Screenshot", "image", by);
    await ctx.db.patch(listing._id, {
      galleryIds: listing.galleryIds.map((g) => (g === from ? to : g)),
      updatedAt: Date.now(),
    });
  } else if (listing.videoId === from) {
    await assertMedia(ctx, to, "Preview video", "video", by);
    await ctx.db.patch(listing._id, { videoId: to, updatedAt: Date.now() });
  } else {
    fail("That file is no longer on this listing. Reload and try again.");
  }
}

const serverFile = v.object({
  store: v.optional(v.literal("r2")),
  fileId: v.string(),
  url: v.string(),
  filePath: v.string(),
  kind: v.union(v.literal("image"), v.literal("video")),
  contentType: v.string(),
  size: v.number(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
});

/** Record an ImageKit file uploaded server-side (importer, CLI); no user session. */
export const registerInternal = internalMutation({
  args: serverFile.fields,
  returns: v.id("media"),
  handler: async (ctx, args) => {
    checkLimits(args.kind, args.contentType, args.size);
    const existing = await ctx.db
      .query("media")
      .withIndex("by_fileId", (q) => q.eq("fileId", args.fileId))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("media", { ...args, createdAt: Date.now() });
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Recent post pictures (the Studio's post editor)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How far back recentSocial and library look (newest rows first); the media
 * table has no role index.
 * TODO: older Studio files drop out of the library once listing screenshots
 * and preview videos push them past this window, with nothing to say so. Add
 * an index that reads only Studio files (a `studio` flag, or a stored folder
 * with `by_folder`), set in registerSocial and registerSocialVideo with a
 * backfill, and page media.library over it (docs/post-editing.md section 4).
 */
const RECENT_SCAN = 2000;

/**
 * Admin: the post pictures made or uploaded in the Studio, newest first
 * (/social/graphics: mockups, device uploads and older renders; older carousel
 * slides too), each saying whether it is a mockup. Never invalid files or
 * videos, and never a mockup's source screenshot. Limit 1-100 (default 30).
 * No Studio screen uses it since the library (media.library) replaced the
 * post editor's Recent tab; kept for scripts and outside callers.
 */
export const recentSocial = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(mediaEntryWithMockup),
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const n = Math.min(Math.max(Math.floor(limit ?? 30), 1), 100);
    const rows = await ctx.db.query("media").order("desc").take(RECENT_SCAN);
    const sources = new Set(rows.map((row) => row.mockupOf).filter((id) => !!id));
    const picked = rows
      .filter((row) => {
        if (row.invalid || row.kind !== "image" || sources.has(row._id)) return false;
        const r = roleOf(row);
        return r === "graphic" || r === "carousel";
      })
      .slice(0, n);
    return await Promise.all(picked.map(async (row) => ({ ...mediaEntryOf(row), mockup: await mockupViewOf(ctx, row) })));
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The library: every picture and video uploaded or made in the Studio, to use
// again without uploading it again (Create, the post editor)
// ─────────────────────────────────────────────────────────────────────────────

const vLibraryKind = v.union(v.literal("image"), v.literal("video"));

/**
 * Admin: the Studio's library, newest first (lib/mediaEntry.ts isLibraryRow):
 * post pictures in /social/graphics and /social/carousels, and MP4 videos of
 * 100 MB or less under /social/ (device uploads, videos made in a scene,
 * reels; not the removed reel editor's MOV / WebM clips). Unlike
 * recentSocial, a mockup's source is in (it is the original upload). Never
 * invalid files, listing screenshots or preview videos. Each item has its
 * video length and scene recipe. Looks through the newest RECENT_SCAN rows;
 * `more` says more items match past `limit` (1-200, default 60).
 */
export const library = query({
  args: { kind: v.optional(vLibraryKind), limit: v.optional(v.number()) },
  returns: v.object({ items: v.array(libraryItem), more: v.boolean() }),
  handler: async (ctx, { kind, limit }) => {
    await requireAdmin(ctx);
    const n = libraryLimit(limit);
    const rows = await ctx.db.query("media").order("desc").take(RECENT_SCAN);
    const matching = rows.filter((row) => isLibraryRow(row, kind));
    const items = await Promise.all(matching.slice(0, n).map((row) => libraryItemOf(ctx, row)));
    return { items, more: matching.length > n };
  },
});

/** The most ids libraryByIds reads (a post holds 10 at most). */
export const LIBRARY_BY_IDS_MAX = 10;

/**
 * Admin: library items by id, in the order asked (Create's
 * "/create?add=<id>,<id>"). Ids are plain strings, so a stale or mistyped
 * link is skipped rather than failing the page: ids that are not media ids,
 * missing rows, invalid files and rows outside the library are left out, a
 * repeated id counts once, and only the first LIBRARY_BY_IDS_MAX are read.
 */
export const libraryByIds = query({
  args: { ids: v.array(v.string()) },
  returns: v.array(libraryItem),
  handler: async (ctx, { ids }) => {
    await requireAdmin(ctx);
    const out = [];
    for (const raw of [...new Set(ids)].slice(0, LIBRARY_BY_IDS_MAX)) {
      const id = ctx.db.normalizeId("media", raw);
      const row = id ? await ctx.db.get(id) : null;
      if (row && isLibraryRow(row)) out.push(await libraryItemOf(ctx, row));
    }
    return out;
  },
});

/**
 * CLI: register an uploaded ImageKit file and swap it in for `from` on a
 * listing (a Convex storage file being moved, or a bigger ImageKit file
 * being replaced by a compressed one), then delete `from`.
 */
export const adoptFile = internalMutation({
  args: { listingId: v.id("listings"), from: vMediaId, file: serverFile },
  returns: v.id("media"),
  handler: async (ctx, { listingId, from, file }) => {
    const listing = await ctx.db.get(listingId);
    if (!listing) fail("Listing not found.");
    checkLimits(file.kind, file.contentType, file.size);
    const to = await ctx.db.insert("media", { ...file, createdAt: Date.now() });
    await swapOnListing(ctx, listing, from, to, "server");
    await deleteMedia(ctx, from, "server");
    return to;
  },
});

/** CLI: delete every Convex storage file no listing points at. */
export const deleteOrphanStorage = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), stillUsed: v.number() }),
  handler: async (ctx) => {
    const used = new Set<string>();
    for (const l of await ctx.db.query("listings").take(1000)) {
      for (const id of [l.coverId, ...(l.galleryIds ?? []), ...(l.videoId ? [l.videoId] : [])]) used.add(id);
    }
    // Originals kept behind mockup covers (Cover tool) are still in use.
    for (const m of await ctx.db.query("media").take(5000)) if (m.mockupOf) used.add(m.mockupOf);
    let deleted = 0;
    let stillUsed = 0;
    for (const file of await ctx.db.system.query("_storage").take(2000)) {
      if (used.has(file._id)) stillUsed++;
      else {
        await ctx.storage.delete(file._id);
        deleted++;
      }
    }
    return { deleted, stillUsed };
  },
});

/** CLI: preview videos still on ImageKit bigger than minBytes (scripts/videos-to-r2.mjs moves them to R2). */
export const largeVideos = internalQuery({
  args: { minBytes: v.number() },
  returns: v.array(
    v.object({
      listingId: v.id("listings"),
      slug: v.string(),
      mediaId: v.id("media"),
      url: v.string(),
      size: v.number(),
    }),
  ),
  handler: async (ctx, { minBytes }) => {
    const out: { listingId: Id<"listings">; slug: string; mediaId: Id<"media">; url: string; size: number }[] = [];
    for (const l of await ctx.db.query("listings").take(1000)) {
      if (!l.videoId) continue;
      const mediaId = ctx.db.normalizeId("media", l.videoId);
      const row = mediaId ? await ctx.db.get(mediaId) : null;
      if (mediaId && row && !row.invalid && row.store !== "r2" && row.size > minBytes) {
        out.push({ listingId: l._id, slug: l.slug, mediaId, url: row.url, size: row.size });
      }
    }
    return out;
  },
});

/**
 * Admin: every preview video still on ImageKit, with a URL for the original
 * upload (tr=orig-true: delivered as stored, no processing units). The
 * overview's media panel re-encodes each one and moves it to R2.
 */
export const imagekitVideos = query({
  args: {},
  returns: v.array(
    v.object({ listingId: v.id("listings"), slug: v.string(), title: v.string(), id: v.id("media"), url: v.string() }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const out = [];
    for (const l of await ctx.db.query("listings").take(1000)) {
      const mediaId = l.videoId ? ctx.db.normalizeId("media", l.videoId) : null;
      const row = mediaId ? await ctx.db.get(mediaId) : null;
      if (!mediaId || !row || row.invalid || row.store === "r2") continue;
      const url = new URL(row.url);
      url.searchParams.set("tr", "orig-true");
      out.push({ listingId: l._id, slug: l.slug, title: l.title, id: mediaId, url: url.toString() });
    }
    return out;
  },
});

/**
 * Admin: put a newly uploaded file where an older one was (a Convex storage
 * file, or a video still on ImageKit), then delete the old one.
 */
export const adoptLegacy = mutation({
  args: { listingId: v.id("listings"), from: vMediaId, to: v.id("media") },
  returns: v.null(),
  handler: async (ctx, { listingId, from, to }) => {
    const admin = await requireAdmin(ctx);
    const listing = await ctx.db.get(listingId);
    if (!listing) fail("Listing not found.");
    await swapOnListing(ctx, listing, from, to, admin);
    await deleteMedia(ctx, from, admin);
    return null;
  },
});
