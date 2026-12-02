"use client";

// Post pictures going up from the browser (docs/post-editing.md section 4),
// straight to ImageKit's /social/graphics folder with a signature from
// media.socialUploadAuth, then registered with media.registerSocial:
//  - an image from the device: checked, redrawn as a JPEG when it isn't a
//    small enough JPEG or PNG (at most 4096 px wide, 8192 px tall, 5 MB);
//  - a picture the Studio made (a mockup, an image with a badge): a finished
//    JPEG, with the screenshot it came from and its settings so it can be
//    opened and changed again.

import { UploadError, postSignedUpload, type UploadAuth } from "@/lib/imagekitUpload";
import type { SceneVideo } from "@/lib/mockup/video";
import { UPLOAD_MAX_BYTES, fitSide, pickedFileProblem, uploadAsIs, type MockupOf, type Picked } from "./mediaEdit";

export type FinalAuth = UploadAuth;
export type GetFinalAuth = (args: { name: string; contentType: "image/jpeg" | "image/png" }) => Promise<FinalAuth>;
export type RegisterSocial = (args: {
  url: string;
  fileId: string;
  filePath: string;
  size: number;
  width: number;
  height: number;
  contentType: string;
  source?: string;
  mockup?: MockupOf["settings"];
}) => Promise<unknown>;

async function readImage(file: File) {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new UploadError("This browser can't read that image. Use a JPEG or PNG.");
  }
}

/** The file to upload: as it is, or redrawn as a JPEG (white under any transparency), smaller until it fits 5 MB. */
async function prepare(file: File): Promise<{ blob: Blob; width: number; height: number; type: string }> {
  const bitmap = await readImage(file);
  try {
    if (uploadAsIs(file, bitmap.width, bitmap.height)) return { blob: file, width: bitmap.width, height: bitmap.height, type: file.type };
    const { width, height } = fitSide(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) throw new UploadError("This browser can't convert that image. Use a JPEG or PNG.");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, height);
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, width, height);
    for (const q of [0.9, 0.82, 0.72, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
      if (blob && blob.size <= UPLOAD_MAX_BYTES) return { blob, width, height, type: "image/jpeg" };
    }
    throw new UploadError("That image is still over 5 MB after compression. Pick a smaller one.");
  } finally {
    bitmap.close();
  }
}

/** Uploads one image from the device; returns it as a picked item (role "upload"). */
export async function uploadDeviceImage(file: File, name: string, getAuth: GetFinalAuth, register: RegisterSocial): Promise<Picked> {
  const problem = pickedFileProblem(file);
  if (problem) throw new UploadError(problem);
  const { blob, width, height, type } = await prepare(file);
  // The server names the file and pins the folder (/social/graphics) in the signed token.
  const out = await postSignedUpload(blob, await getAuth({ name, contentType: type === "image/png" ? "image/png" : "image/jpeg" }));
  const w = out.width ?? width;
  const h = out.height ?? height;
  await register({ url: out.url, fileId: out.fileId, filePath: out.filePath, size: out.size ?? blob.size, width: w, height: h, contentType: type });
  return { kind: "image", url: out.url, role: "upload", width: w, height: h, mockup: null };
}

/**
 * Uploads a picture the Studio made (a JPEG of 5 MB or less); returns it as a
 * picked item. `recipe`: the screenshot it was made from and the scene
 * settings, kept so the picture can be edited again.
 */
export async function uploadMadePicture(
  picture: { blob: Blob; width: number; height: number },
  name: string,
  getAuth: GetFinalAuth,
  register: RegisterSocial,
  recipe?: { source: string; mockup: MockupOf["settings"] } | null,
): Promise<Picked> {
  if (picture.blob.size > UPLOAD_MAX_BYTES) throw new UploadError("That picture came out over 5 MB. Pick a smaller shape or a simpler screenshot.");
  const out = await postSignedUpload(picture.blob, await getAuth({ name, contentType: "image/jpeg" }));
  const w = out.width ?? picture.width;
  const h = out.height ?? picture.height;
  await register({
    url: out.url,
    fileId: out.fileId,
    filePath: out.filePath,
    size: out.size ?? picture.blob.size,
    width: w,
    height: h,
    contentType: "image/jpeg",
    ...(recipe ? { source: recipe.source, mockup: recipe.mockup } : {}),
  });
  return { kind: "image", url: out.url, role: recipe ? "mockup" : "graphic", width: w, height: h, mockup: recipe ? { sourceUrl: recipe.source, settings: recipe.mockup } : null };
}

export type PostVideoUploadUrl = (args: { name: string; size: number }) => Promise<{ uploadUrl: string; key: string }>;
export type RegisterMadeVideo = (args: {
  key: string;
  size: number;
  width?: number;
  height?: number;
  durationSec?: number;
  source?: string;
  mockup?: MockupOf["settings"];
}) => Promise<{ url: string }>;

/**
 * Uploads a video the Studio made (put in a scene, or given a badge) to R2
 * as it is, and records it (media.registerSocialVideo); returns it as a
 * picked item. `recipe`: the video it was made from and the scene settings,
 * kept so it can be edited again.
 */
export async function uploadMadeVideo(
  video: SceneVideo,
  name: string,
  getUrl: PostVideoUploadUrl,
  register: RegisterMadeVideo,
  recipe?: { source: string; mockup: MockupOf["settings"] } | null,
): Promise<Picked> {
  const { uploadUrl, key } = await getUrl({ name, size: video.blob.size });
  const res = await fetch(uploadUrl, { method: "PUT", body: video.blob, headers: { "Content-Type": "video/mp4" } });
  if (!res.ok) throw new UploadError(`The video upload failed (HTTP ${res.status}). Try again.`);
  const { url } = await register({
    key,
    size: video.blob.size,
    width: video.width,
    height: video.height,
    durationSec: video.durationSec,
    ...(recipe ? { source: recipe.source, mockup: recipe.mockup } : {}),
  });
  return {
    kind: "video",
    url,
    role: recipe ? "mockup" : "video",
    width: video.width,
    height: video.height,
    durationSec: video.durationSec,
    mockup: recipe ? { sourceUrl: recipe.source, settings: recipe.mockup } : null,
  };
}
