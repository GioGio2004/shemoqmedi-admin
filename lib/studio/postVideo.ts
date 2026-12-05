// "Upload video": a video from the device for a post, sent straight to R2.
//
// Instagram and Facebook fetch the file from its public URL and take an MP4
// (H.264 or HEVC picture, AAC sound). So:
//  - an MP4 of 100 MB or less with such a picture goes up exactly as it is
//    (nothing is re-encoded, nothing is lost);
//  - anything else (a MOV, another codec, a bigger file) is converted in this
//    browser to an H.264 + AAC MP4, at most 1920 px on its longer side, with
//    its sound kept. A browser that can't encode video says so instead.
//
// The upload URL is signed by Convex (media.socialVideoUploadUrl) and the
// file is registered with media.registerSocialVideo, which returns its
// public URL for the post.

import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality } from "mediabunny";
import { h264Encoders } from "@/lib/h264Encoders";
import { UploadError } from "@/lib/imagekitUpload";

/** Keep equal to SOCIAL_VIDEO_MAX_BYTES in convex/lib/mediaEntry.ts (also exported from convex/media.ts). */
export const POST_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
/** Largest file read before converting. */
export const POST_VIDEO_INPUT_MAX = 1024 * 1024 * 1024;
const MAX_SIDE = 1920;
const MAX_FPS = 30;
const VIDEO_BITRATE = 6_000_000;

export type PostVideo = { blob: Blob; width: number | null; height: number | null; durationSec: number | null; converted: boolean };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Why a picked file can't be a post video at all, or null. */
export function postVideoProblem(file: { type: string; size: number; name?: string }) {
  const looksVideo = file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name ?? "");
  if (!looksVideo) return "Pick a video (MP4 or MOV).";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > POST_VIDEO_INPUT_MAX) return "That video is over 1 GB. Export a smaller one.";
  return null;
}

/** The file to upload: the MP4 as it is when the networks take it, else converted here. */
export async function preparePostVideo(file: File, onProgress?: (fraction: number) => void): Promise<PostVideo> {
  const problem = postVideoProblem(file);
  if (problem) throw new UploadError(problem);
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    let track;
    let duration: number;
    try {
      track = await input.getPrimaryVideoTrack();
      duration = await input.computeDuration();
    } catch {
      // A file this browser can't open: an MP4 can still go up as it is (the networks read it themselves).
      if (file.type === "video/mp4" && file.size <= POST_VIDEO_MAX_BYTES) return { blob: file, width: null, height: null, durationSec: null, converted: false };
      throw new UploadError("This video could not be read. Export it as an MP4 and try again.");
    }
    if (!track) throw new UploadError("This file has no video in it.");
    const durationSec = Number.isFinite(duration) && duration > 0 ? duration : null;
    const sourceW = track.displayWidth;
    const sourceH = track.displayHeight;
    const codec = track.codec;
    const mp4 = file.type === "video/mp4" || /\.(mp4|m4v)$/i.test(file.name);
    if (mp4 && (codec === "avc" || codec === "hevc") && file.size <= POST_VIDEO_MAX_BYTES) {
      return { blob: file, width: sourceW, height: sourceH, durationSec, converted: false };
    }

    const scale = Math.min(1, MAX_SIDE / Math.max(sourceW, sourceH));
    const width = even(sourceW * scale);
    const height = even(sourceH * scale);
    const quality = new Quality({ bitrate: VIDEO_BITRATE, bitrateMode: "variable" });
    const cannot = new UploadError(
      mp4 && file.size > POST_VIDEO_MAX_BYTES
        ? `That video is ${mb(file.size)}; a post takes 100 MB at most, and this browser can't make it smaller. Export a shorter or smaller MP4.`
        : "This browser can't convert that video. Export it as an MP4 (H.264) of 100 MB or less, or use a recent Chrome, Edge or Safari.",
    );
    // The software encoder first: Chrome's hardware one flashes blocks on pale backgrounds (lib/h264Encoders.ts).
    const encoders = await h264Encoders(width, height, quality);
    if (!encoders.length) throw cannot;

    let fps = 0;
    try {
      fps = (await track.computePacketStats(120)).averagePacketRate;
    } catch {
      // unknown: keep the source frame rate
    }
    // Each encoder in turn: one that fails to start or stops halfway hands over to the next.
    let buffer: ArrayBuffer | null = null;
    for (const hardwareAcceleration of encoders) {
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
      try {
        const conversion = await Conversion.init({
          input,
          output,
          tracks: "primary",
          video: { codec: "avc", width, height, fit: "fill", quality, hardwareAcceleration, ...(fps > MAX_FPS + 1 ? { frameRate: MAX_FPS } : {}), forceTranscode: true },
          audio: { codec: "aac", quality: new Quality({ bitrate: 160_000 }) },
          tags: {},
          showWarnings: false,
        });
        if (!conversion.isValid) continue;
        if (onProgress) conversion.onProgress = (p) => onProgress(p);
        await conversion.execute();
        buffer = output.target.buffer;
        if (buffer) break;
      } catch {
        // the next encoder, if any
      }
    }
    if (!buffer) throw cannot;
    const blob = new Blob([buffer], { type: "video/mp4" });
    if (blob.size > POST_VIDEO_MAX_BYTES) throw new UploadError(`That video is still ${mb(blob.size)} after converting; a post takes 100 MB at most. Trim it and try again.`);
    return { blob, width, height, durationSec, converted: true };
  } finally {
    input.dispose();
  }
}

export type PostVideoUploadUrl = (args: { name: string; size: number }) => Promise<{ uploadUrl: string; key: string }>;
export type RegisterPostVideo = (args: { key: string; size: number; width?: number; height?: number; durationSec?: number }) => Promise<{ url: string }>;

/**
 * Prepares and uploads one post video; returns its public URL and what is
 * known about it. `onStage` says what is happening ("Converting 42%",
 * "Uploading").
 */
export async function uploadPostVideo(file: File, name: string, getUploadUrl: PostVideoUploadUrl, register: RegisterPostVideo, onStage?: (stage: string) => void) {
  onStage?.("Reading the video…");
  const video = await preparePostVideo(file, (p) => onStage?.(`Converting ${Math.round(p * 100)}%`));
  onStage?.("Uploading…");
  const { uploadUrl, key } = await getUploadUrl({ name, size: video.blob.size });
  const res = await fetch(uploadUrl, { method: "PUT", body: video.blob, headers: { "Content-Type": "video/mp4" } });
  if (!res.ok) throw new UploadError(`The video upload failed (HTTP ${res.status}). Try again.`);
  const { url } = await register({
    key,
    size: video.blob.size,
    ...(video.width && video.height ? { width: video.width, height: video.height } : {}),
    ...(video.durationSec ? { durationSec: video.durationSec } : {}),
  });
  return { url, width: video.width, height: video.height, durationSec: video.durationSec, converted: video.converted };
}
