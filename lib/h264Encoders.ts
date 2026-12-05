// Which H.264 encoder Studio and preview videos are made with (identical copy in shemoqmedi/lib/h264Encoders.ts).
//
// Chrome's hardware H.264 encoder on a Windows laptop (the GPU's, through
// Media Foundation) now and then writes a frame with black and white blocks
// in flat, pale areas: a scene's light background flashed them for a single
// frame, a few dozen times a video (Studio posts of 3 and 5 Dec 2026).
// Chrome's software encoder (OpenH264) makes the same video without them and
// was faster in the same test, so it is tried first. Browsers without one
// (Safari, Chrome on Android) use the encoder they have.

import { canEncodeVideo, type Quality } from "mediabunny";

export type H264Encoder = "prefer-software" | "no-preference";

/** The H.264 encoders this browser has for this size and quality, the one to try first first; empty when it has none. */
export async function h264Encoders(width: number, height: number, quality: Quality): Promise<H264Encoder[]> {
  if (typeof VideoEncoder === "undefined") return [];
  const found: H264Encoder[] = [];
  for (const hardwareAcceleration of ["prefer-software", "no-preference"] as const) {
    const ok = await canEncodeVideo("avc", { width, height, quality, hardwareAcceleration }).catch(() => false);
    if (ok) found.push(hardwareAcceleration);
  }
  return found;
}
