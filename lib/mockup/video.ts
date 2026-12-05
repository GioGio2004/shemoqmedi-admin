// A video put into a licensed photo-mockup scene, frame by frame, in the
// browser: each frame of the source becomes the screen's picture
// (lib/mockup/compose.ts), the badge can go on top, and the frames are
// encoded to an H.264 MP4 (with the source's sound when asked) with
// mediabunny and WebCodecs. Nothing leaves the computer until the finished
// file is uploaded; the scenes never do.

import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, VideoSample } from "mediabunny";
import { h264Encoders } from "@/lib/h264Encoders";
import { createMockupRenderer, drawMockup, type MockupLayers, type MockupView } from "./compose";
import { drawFramed } from "./framed";

/** Longest video that can be put in a scene here (the browser holds the result in memory). */
export const SCENE_VIDEO_MAX_SECONDS = 180;
const MAX_FPS = 30;

/** A badge drawn on every frame: its art, and where it goes on a width x height frame. */
export type SceneVideoBadge = { image: ImageBitmap; place: (width: number, height: number) => { x: number; y: number; w: number; h: number } };

export type SceneVideoOptions = {
  /** The source video file. */
  source: Blob;
  /**
   * The scene and framing; null = the video as it is (only the badge is
   * added). `backdrop`: the picture view.bgImage names, decoded.
   */
  scene: { layers: MockupLayers; view: MockupView; backdrop?: ImageBitmap | null } | null;
  /** No scene: the video set whole in the middle of a background picture, at `scale` of the frame (needs width and height). */
  frame?: { image: ImageBitmap; scale: number } | null;
  /** Size of the finished video (even numbers). For `scene: null`, the source's own size (scaled down to fit) is used when missing. */
  width?: number;
  height?: number;
  badge?: SceneVideoBadge | null;
  /** Keep the source's sound (Studio posts); listing previews play muted, so they drop it. */
  keepAudio: boolean;
  /** The finished file must stay under this size: the bitrate is chosen from the video's length. */
  maxBytes: number;
  /** Highest video bitrate, bits per second. */
  maxBitrate?: number;
  maxSeconds?: number;
  onProgress?: (fraction: number) => void;
};

export type SceneVideo = { blob: Blob; width: number; height: number; durationSec: number };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The video bitrate that keeps a file of `seconds` under `maxBytes` (90% of it, the sound's share taken off). */
export function bitrateFor(seconds: number, maxBytes: number, maxBitrate: number, audio: boolean) {
  const budget = (maxBytes * 8 * 0.9) / Math.max(1, seconds) - (audio ? 160_000 : 0);
  return Math.max(800_000, Math.min(maxBitrate, Math.floor(budget)));
}

/** Width and height for a video shown as it is: its own size, at most 1920 on the longer side, even numbers. */
export function plainSize(width: number, height: number, maxSide = 1920) {
  const k = Math.min(1, maxSide / Math.max(width, height));
  return { width: even(width * k), height: even(height * k) };
}

/**
 * Draws the source video into the scene (or as it is, with the badge) and
 * returns the finished MP4. Throws an Error with a message for the person
 * when the browser can't read or encode the video, or the video is too long.
 */
export async function renderSceneVideo(o: SceneVideoOptions): Promise<SceneVideo> {
  const input = new Input({ source: new BlobSource(o.source), formats: ALL_FORMATS });
  const gl = o.scene ? document.createElement("canvas") : null;
  const renderer = gl ? createMockupRenderer(gl) : null;
  try {
    let track;
    let duration: number;
    try {
      track = await input.getPrimaryVideoTrack();
      duration = await input.computeDuration();
    } catch {
      throw new Error("This browser can't read that video. Export it as an MP4 and try again.");
    }
    if (!track) throw new Error("That file has no video in it.");
    const max = o.maxSeconds ?? SCENE_VIDEO_MAX_SECONDS;
    if (!(duration > 0)) throw new Error("This video's length can't be read. Export it as an MP4 and try again.");
    if (duration > max + 0.5) throw new Error(`A video in a scene can be ${max} seconds at most (this one is ${Math.round(duration)} s).`);

    const size = o.width && o.height ? { width: even(o.width), height: even(o.height) } : plainSize(track.displayWidth, track.displayHeight);
    const { width, height } = size;
    const bitrate = bitrateFor(duration, o.maxBytes, o.maxBitrate ?? 8_000_000, o.keepAudio);
    const quality = new Quality({ bitrate, bitrateMode: "variable" });
    // The software encoder first: Chrome's hardware one flashes blocks on pale backgrounds (lib/h264Encoders.ts).
    const encoders = await h264Encoders(width, height, quality);
    if (!encoders.length) throw new Error("This browser can't make videos. Use a recent Chrome or Edge on a computer.");

    let fps = 0;
    try {
      fps = (await track.computePacketStats(120)).averagePacketRate;
    } catch {
      // unknown: keep the source frame rate
    }

    const badgeBox = o.badge ? o.badge.place(width, height) : null;
    const out = new OffscreenCanvas(width, height);
    const g = out.getContext("2d");
    if (!g) throw new Error("This browser can't make videos. Use a recent Chrome or Edge on a computer.");
    if (renderer && o.scene) {
      renderer.setScene(o.scene.layers);
      renderer.setBackdrop(o.scene.view.bgImage ? (o.scene.backdrop ?? null) : null);
    }
    let first = true;

    const process = (sample: VideoSample) => {
      const frame = sample.toVideoFrame();
      try {
        if (renderer && gl && o.scene) {
          // The first frame sets the colour shown below a short video; later frames keep it.
          renderer.setShot(frame, { keepFill: !first });
          drawMockup(renderer, gl, g, width, height, o.scene.view, 1.5);
        } else if (o.frame) {
          drawFramed(g, width, height, o.frame.image, frame, o.frame.scale);
        } else {
          g.fillStyle = "#000";
          g.fillRect(0, 0, width, height);
          g.imageSmoothingQuality = "high";
          g.drawImage(frame, 0, 0, width, height);
        }
        first = false;
        if (o.badge && badgeBox) {
          g.imageSmoothingQuality = "high";
          g.drawImage(o.badge.image, badgeBox.x, badgeBox.y, badgeBox.w, badgeBox.h);
        }
      } finally {
        frame.close();
      }
      // A copy of this frame (the canvas is drawn over for the next one); the encoder closes it.
      return new VideoSample(out, { timestamp: sample.timestamp, duration: sample.duration });
    };

    // Each encoder in turn: one that fails to start or stops halfway hands over to the next.
    let buffer: ArrayBuffer | null = null;
    let failure: unknown = null;
    for (const hardwareAcceleration of encoders) {
      first = true;
      const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
      try {
        const conversion = await Conversion.init({
          input,
          output,
          tracks: "primary",
          video: {
            codec: "avc",
            quality,
            hardwareAcceleration,
            process,
            processedWidth: width,
            processedHeight: height,
            forceTranscode: true,
            ...(fps > MAX_FPS + 1 ? { frameRate: MAX_FPS } : {}),
          },
          audio: o.keepAudio ? { codec: "aac", quality: new Quality({ bitrate: 160_000 }) } : { discard: true },
          tags: {},
          showWarnings: false,
        });
        if (!conversion.isValid) throw new Error("This browser can't make this video. Export it as an MP4 (H.264) and try again.");
        if (o.onProgress) conversion.onProgress = (p) => o.onProgress?.(p);
        await conversion.execute();
        buffer = output.target.buffer;
        if (buffer) break;
      } catch (error) {
        failure = error;
      }
    }
    if (!buffer) throw failure instanceof Error ? failure : new Error("The video could not be finished. Try again.");
    const blob = new Blob([buffer], { type: "video/mp4" });
    if (blob.size > o.maxBytes) {
      throw new Error(`The finished video is ${Math.round(blob.size / 1024 / 1024)} MB, over the ${Math.round(o.maxBytes / 1024 / 1024)} MB limit. Trim the video and try again.`);
    }
    return { blob, width, height, durationSec: duration };
  } finally {
    input.dispose();
    renderer?.dispose();
    renderer?.release();
  }
}

/** A video URL (R2, a local blob: URL) as a file for renderSceneVideo. */
export async function loadVideoFile(url: string): Promise<Blob> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`The video could not be loaded (HTTP ${res.status}).`);
  return await res.blob();
}
