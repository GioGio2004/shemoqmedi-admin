// One-off: give the images already on ImageKit the branded names new uploads
// get (lib/imageNames.ts, 4 Dec 2026):
//
//   /listings/nebski-dev/nebski-dev-website-cover_EcFzta6uj.webp
//   → /listings/nebski-dev/nebski-dev-portfolio-cover-shemoqmedi-space_EcFzta6uj.webp
//
//   /listings/jury-nika-kvatsabaia/jury-nika-kvatsabaia-website-avatar_ou_NYGlok.webp
//   → /listings/jury-nika-kvatsabaia/nika-kvatsabaia-juror-shemoqmedi-space_ou_NYGlok.webp
//
// Covers a listing's cover and gallery screenshots, the originals behind its
// Cover-tool mockups, juror photos, and the public copies of creator and juror
// sign-in photos (/portraits/, users.publicPhoto). Files nothing points at, videos (R2),
// post graphics (/social/) and guide images are left alone. The folder and
// ImageKit's unique suffix stay; only the name changes, so the file id stays
// too. The media row's url and filePath follow, and so do Studio posts that
// show the picture by URL.
//
// Always look at the dry run first; it changes nothing:
//   npx convex run --prod renameImages:run '{"dryRun": true}'
// Then rename, a batch at a time (safe to repeat; renamed files are skipped):
//   npx convex run --prod renameImages:run '{"dryRun": false, "limit": 50}'
//
// The old URLs stop working on ImageKit once renamed (cached copies at
// ImageKit's CDN and Vercel's image cache keep serving for a while). Search
// engines treat the new names as new images.

import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { portraitBase } from "./portraits";
import {
  hasImageBrand,
  jurorImageBase,
  listingImageBase,
  oldListingLabel,
  splitFileName,
} from "./lib/imageNames";

const planItem = v.object({
  mediaId: v.id("media"),
  filePath: v.string(),
  newName: v.string(),
  /** "listing <slug>" or "juror <slug>". */
  owner: v.string(),
});

const skippedItem = v.object({ filePath: v.string(), reason: v.string() });

const portraitItem = v.object({ userId: v.id("users"), url: v.string(), newName: v.string() });

const planResult = v.object({
  items: v.array(planItem),
  portraits: v.array(portraitItem),
  skipped: v.array(skippedItem),
  alreadyNamed: v.number(),
});

/** Old name → new name for every image that needs one. Reads only. */
export const plan = internalQuery({
  args: {},
  returns: planResult,
  handler: async (ctx) => {
    // Who uses each file: a listing (cover / gallery, with the gallery position) or a juror.
    const listingOf = new Map<string, { listing: Doc<"listings">; position: number }>();
    for await (const l of ctx.db.query("listings")) {
      listingOf.set(l.coverId, { listing: l, position: 1 });
      (l.galleryIds ?? []).forEach((id, i) => listingOf.set(id, { listing: l, position: i + 2 }));
    }
    const jurorOf = new Map<string, Doc<"jurors">>();
    for await (const j of ctx.db.query("jurors")) if (j.avatarId) jurorOf.set(j.avatarId, j);

    const rows: Doc<"media">[] = [];
    for await (const m of ctx.db.query("media")) rows.push(m);
    // The original behind a mockup belongs to the mockup's listing.
    for (const m of rows) {
      const owner = listingOf.get(m._id);
      if (owner && m.mockupOf && !listingOf.has(m.mockupOf)) listingOf.set(m.mockupOf, owner);
    }

    const items: (typeof planItem.type)[] = [];
    const skipped: (typeof skippedItem.type)[] = [];
    let alreadyNamed = 0;
    for (const m of rows) {
      if (m.store === "r2" || m.kind !== "image" || m.invalid || !m.filePath.startsWith("/listings/")) continue;
      const slash = m.filePath.lastIndexOf("/");
      const fileName = m.filePath.slice(slash + 1);
      if (hasImageBrand(fileName)) {
        alreadyNamed += 1;
        continue;
      }
      const { base, suffix, ext } = splitFileName(fileName);
      const juror = jurorOf.get(m._id);
      const listing = listingOf.get(m._id);
      let newBase: string;
      let owner: string;
      if (juror) {
        newBase = jurorImageBase(juror.slug);
        owner = `juror ${juror.slug}`;
      } else if (listing) {
        const label = oldListingLabel(base) ?? (listing.position === 1 ? "cover" : `screenshot-${listing.position}`);
        newBase = listingImageBase(listing.listing.slug, listing.listing.category, label);
        owner = `listing ${listing.listing.slug}`;
      } else {
        skipped.push({ filePath: m.filePath, reason: "nothing uses this file" });
        continue;
      }
      items.push({ mediaId: m._id, filePath: m.filePath, newName: `${newBase}${suffix}${ext}`, owner });
    }
    // Two files may not end up with one name (same folder, same new name).
    const seen = new Set<string>();
    const unique = items.filter((it) => {
      const key = `${it.filePath.slice(0, it.filePath.lastIndexOf("/"))}/${it.newName}`;
      if (seen.has(key)) {
        skipped.push({ filePath: it.filePath, reason: `same new name as another file: ${it.newName}` });
        return false;
      }
      seen.add(key);
      return true;
    });
    // Public photo copies made before the names existed ("portrait_<suffix>.jpg").
    const portraits: (typeof portraitItem.type)[] = [];
    for await (const u of ctx.db.query("users")) {
      if (!u.publicPhoto) continue;
      const fileName = u.publicPhoto.url.slice(u.publicPhoto.url.lastIndexOf("/") + 1).split("?")[0];
      if (hasImageBrand(fileName)) {
        alreadyNamed += 1;
        continue;
      }
      const { suffix, ext } = splitFileName(fileName);
      portraits.push({ userId: u._id, url: u.publicPhoto.url, newName: `${await portraitBase(ctx, u._id)}${suffix}${ext}` });
    }
    return { items: unique, portraits, skipped, alreadyNamed };
  },
});

/** Points the media row (and Studio posts that use the picture by URL) at the renamed file. */
export const applyRename = internalMutation({
  args: { mediaId: v.id("media"), oldFilePath: v.string(), newName: v.string() },
  returns: v.object({ oldUrl: v.string(), newUrl: v.string(), posts: v.number() }),
  handler: async (ctx, { mediaId, oldFilePath, newName }) => {
    const row = await ctx.db.get(mediaId);
    if (!row || row.filePath !== oldFilePath) throw new Error(`media ${mediaId} changed since the plan`);
    const oldName = oldFilePath.slice(oldFilePath.lastIndexOf("/") + 1);
    const newFilePath = `${oldFilePath.slice(0, oldFilePath.lastIndexOf("/") + 1)}${newName}`;
    const oldUrl = row.url;
    const at = oldUrl.lastIndexOf(oldName);
    if (at < 0) throw new Error(`media ${mediaId}: url does not end in its file name`);
    const newUrl = oldUrl.slice(0, at) + newName + oldUrl.slice(at + oldName.length);
    await ctx.db.patch(mediaId, { url: newUrl, filePath: newFilePath });

    // Posts keep pictures by URL (media items, facts, older payloads).
    let posts = 0;
    for await (const post of ctx.db.query("socialPosts")) {
      const fields = { media: post.media, facts: post.facts, payload: post.payload };
      const json = JSON.stringify(fields);
      if (!json.includes(oldUrl)) continue;
      const next = JSON.parse(json.split(oldUrl).join(newUrl)) as typeof fields;
      await ctx.db.patch(post._id, next);
      posts += 1;
    }
    return { oldUrl, newUrl, posts };
  },
});

/** Points a user's public photo copy at its renamed file. */
export const applyPortraitRename = internalMutation({
  args: { userId: v.id("users"), oldUrl: v.string(), newName: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, oldUrl, newName }) => {
    const user = await ctx.db.get(userId);
    if (!user?.publicPhoto || user.publicPhoto.url !== oldUrl) throw new Error(`user ${userId}: photo copy changed since the plan`);
    const url = `${oldUrl.slice(0, oldUrl.lastIndexOf("/") + 1)}${newName}`;
    await ctx.db.patch(userId, { publicPhoto: { ...user.publicPhoto, url } });
    return null;
  },
});

/** Renames one file on ImageKit (same folder, same file id). */
async function renameOnImageKit(filePath: string, newFileName: string) {
  const key = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!key) throw new Error("IMAGEKIT_PRIVATE_KEY is not set on this Convex deployment.");
  const res = await fetch("https://api.imagekit.io/v1/files/rename", {
    method: "PUT",
    headers: { Authorization: `Basic ${btoa(`${key}:`)}`, "Content-Type": "application/json" },
    // purgeCache false: the CDN keeps serving the old URL's cached copy while pages catch up.
    body: JSON.stringify({ filePath, newFileName, purgeCache: false }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/**
 * The rename. `dryRun: true` lists what would change and changes nothing.
 * `limit` caps how many files one run renames (default 50).
 */
const runResult = v.object({
  dryRun: v.boolean(),
  toRename: v.number(),
  alreadyNamed: v.number(),
  renamed: v.array(v.object({ from: v.string(), to: v.string(), posts: v.number() })),
  planned: v.array(v.object({ from: v.string(), to: v.string(), owner: v.string() })),
  skipped: v.array(skippedItem),
  failed: v.array(v.object({ filePath: v.string(), error: v.string() })),
});

export const run = internalAction({
  args: { dryRun: v.boolean(), limit: v.optional(v.number()) },
  returns: runResult,
  handler: async (ctx, { dryRun, limit = 50 }): Promise<typeof runResult.type> => {
    const { items, portraits, skipped, alreadyNamed }: typeof planResult.type = await ctx.runQuery(internal.renameImages.plan, {});
    const endpoint = (process.env.IMAGEKIT_URL_ENDPOINT ?? "").trim().replace(/\/+$/, "");
    const portraitPath = (url: string) => (endpoint && url.startsWith(`${endpoint}/`) ? url.slice(endpoint.length) : null);
    const planned = [
      ...items.map((it) => ({ from: it.filePath, to: it.newName, owner: it.owner })),
      ...portraits.map((p) => ({ from: portraitPath(p.url) ?? p.url, to: p.newName, owner: "photo copy" })),
    ];
    const out: typeof runResult.type = { dryRun, toRename: planned.length, alreadyNamed, renamed: [], planned, skipped, failed: [] };
    if (dryRun) return out;
    out.planned = [];
    for (const it of items.slice(0, Math.max(0, Math.floor(limit)))) {
      try {
        await renameOnImageKit(it.filePath, it.newName);
      } catch (error) {
        out.failed.push({ filePath: it.filePath, error: String(error instanceof Error ? error.message : error) });
        continue;
      }
      const done: { posts: number } = await ctx.runMutation(internal.renameImages.applyRename, {
        mediaId: it.mediaId as Id<"media">,
        oldFilePath: it.filePath,
        newName: it.newName,
      });
      out.renamed.push({ from: it.filePath, to: it.newName, posts: done.posts });
    }
    for (const p of portraits.slice(0, Math.max(0, Math.floor(limit) - out.renamed.length - out.failed.length))) {
      const filePath = portraitPath(p.url);
      if (!filePath) {
        out.failed.push({ filePath: p.url, error: "not on this deployment's IMAGEKIT_URL_ENDPOINT" });
        continue;
      }
      try {
        await renameOnImageKit(filePath, p.newName);
      } catch (error) {
        out.failed.push({ filePath, error: String(error instanceof Error ? error.message : error) });
        continue;
      }
      await ctx.runMutation(internal.renameImages.applyPortraitRename, { userId: p.userId, oldUrl: p.url, newName: p.newName });
      out.renamed.push({ from: filePath, to: p.newName, posts: 0 });
    }
    return out;
  },
});
