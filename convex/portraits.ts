// Public portraits (SEO audit, 4 Dec 2026). Creator and juror photos are the
// person's sign-in photo, which Clerk hosts on img.clerk.com. That host's
// robots.txt disallows everything and its images answer with
// `X-Robots-Tag: noindex, nofollow`, so a portrait served from there can never
// appear in image search. For people with a public profile (a claimed creator
// or a claimed juror) we keep a copy on our own ImageKit (/portraits/) and the
// public pages show that copy (users.publicPhoto). The sign-in photo itself
// stays with Clerk; nothing else of the account is copied.
//
//   Clerk webhook (photo changed) ─┐
//   hourly cron (new claims) ──────┴→ syncPortrait → copy (action) → save
//
// Until a copy exists, or while it is stale (the person changed their photo
// and the copy is still running), the public pages show the Clerk URL as
// before: publicPhotoOf never shows an old face.

import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { uploadToImageKitFromServer } from "./lib/imagekitServer";
import { creatorImageBase, jurorImageBase } from "./lib/imageNames";

export const PORTRAIT_FOLDER = "/portraits/";
const PORTRAIT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const PORTRAIT_MAX_BYTES = 5 * 1024 * 1024;

/** The photo the person signed in with, when it is a real one (not Clerk's generated default). */
function realPhoto(user: Doc<"users">) {
  return user.profilePicture && user.hasImage !== false ? user.profilePicture : null;
}

/**
 * The URL public pages use for a person's sign-in photo: our copy when it is
 * a copy of the current photo, else the photo itself. Callers decide whether
 * the photo shows at all (hasImage, the avatar they picked).
 */
export function publicPhotoOf(user: Pick<Doc<"users">, "profilePicture" | "publicPhoto">) {
  if (!user.profilePicture) return null;
  return user.publicPhoto?.source === user.profilePicture ? user.publicPhoto.url : user.profilePicture;
}

/** Someone whose photo shows on a public page: a claimed creator profile or a claimed juror profile. */
async function hasPublicProfile(ctx: MutationCtx, userId: Id<"users">) {
  const creator = await ctx.db
    .query("creators")
    .withIndex("by_claimedBy", (q) => q.eq("claimedBy", userId))
    .first();
  if (creator) return true;
  const juror = await ctx.db
    .query("jurors")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return juror !== null;
}

/**
 * Brings a person's public copy in line with their sign-in photo: copies a
 * new photo for people with a public profile, and deletes the copy when the
 * photo is gone. Safe to call any time; does nothing when already in line.
 */
export async function syncPortrait(ctx: MutationCtx, user: Doc<"users">) {
  const photo = realPhoto(user);
  if (!photo) {
    if (user.publicPhoto) {
      await ctx.db.patch(user._id, { publicPhoto: undefined });
      await ctx.scheduler.runAfter(0, internal.media.deleteRemote, { fileIds: [user.publicPhoto.fileId] });
    }
    return;
  }
  if (user.publicPhoto?.source === photo) return;
  if (!(await hasPublicProfile(ctx, user._id))) return;
  await ctx.scheduler.runAfter(0, internal.portraits.copy, { userId: user._id, source: photo });
}

/** Downloads the sign-in photo and stores it on ImageKit under /portraits/. */
export const copy = internalAction({
  args: { userId: v.id("users"), source: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, source }) => {
    if (!source.startsWith("https://")) return null;
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Portrait download failed (HTTP ${res.status})`);
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!PORTRAIT_TYPES.includes(type)) {
      console.error(`Portrait for ${userId}: not an image (${type || "no type"})`);
      return null;
    }
    const body = await res.blob();
    if (body.size === 0 || body.size > PORTRAIT_MAX_BYTES) {
      console.error(`Portrait for ${userId}: ${body.size} bytes, skipped`);
      return null;
    }
    const ext = type === "image/jpeg" ? "jpg" : type.slice("image/".length);
    const name: string = await ctx.runQuery(internal.portraits.nameFor, { userId });
    const file = await uploadToImageKitFromServer(new Blob([body], { type }), {
      fileName: `${name}.${ext}`,
      folder: PORTRAIT_FOLDER,
      tags: ["portrait"],
    });
    await ctx.runMutation(internal.portraits.save, { userId, source, url: file.url, fileId: file.fileId });
    return null;
  },
});

/**
 * The copy's file name (lib/imageNames.ts): "<juror slug>-juror-shemoqmedi-space"
 * for jurors, else "<creator slug>-creator-shemoqmedi-space".
 */
export async function portraitBase(ctx: QueryCtx, userId: Id<"users">) {
  const juror = await ctx.db
    .query("jurors")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (juror) return jurorImageBase(juror.slug);
  const creator = await ctx.db
    .query("creators")
    .withIndex("by_claimedBy", (q) => q.eq("claimedBy", userId))
    .first();
  return creatorImageBase(creator?.slug ?? "portrait");
}

export const nameFor = internalQuery({
  args: { userId: v.id("users") },
  returns: v.string(),
  handler: async (ctx, { userId }) => await portraitBase(ctx, userId),
});

/** Records a finished copy, unless the photo changed meanwhile; replaces (and deletes) the old copy. */
export const save = internalMutation({
  args: { userId: v.id("users"), source: v.string(), url: v.string(), fileId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, source, url, fileId }) => {
    const user = await ctx.db.get(userId);
    if (!user || realPhoto(user) !== source || user.publicPhoto?.source === source) {
      // Deleted, photo changed again, or a second copy of the same photo: drop this one.
      await ctx.scheduler.runAfter(0, internal.media.deleteRemote, { fileIds: [fileId] });
      return null;
    }
    const old = user.publicPhoto?.fileId;
    await ctx.db.patch(userId, { publicPhoto: { source, url, fileId } });
    if (old && old !== fileId) await ctx.scheduler.runAfter(0, internal.media.deleteRemote, { fileIds: [old] });
    return null;
  },
});

/**
 * Hourly (crons.ts), and the backfill: everyone with a claimed creator or
 * juror profile gets a copy of their current photo. Picks up new claims
 * without hooking every claim path; the photo shows from Clerk until then.
 */
export const syncAll = internalMutation({
  args: {},
  returns: v.object({ checked: v.number() }),
  handler: async (ctx) => {
    const ids = new Set<Id<"users">>();
    for await (const c of ctx.db.query("creators")) if (c.claimedBy) ids.add(c.claimedBy);
    for await (const j of ctx.db.query("jurors")) if (j.userId) ids.add(j.userId);
    for (const id of ids) {
      const user = await ctx.db.get(id);
      if (user) await syncPortrait(ctx, user);
    }
    return { checked: ids.size };
  },
});
