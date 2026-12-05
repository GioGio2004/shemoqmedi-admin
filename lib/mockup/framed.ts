// A picture or video used without a scene, set on a background picture in
// the post's shape (Studio): the background covers the whole frame (centred,
// cropped to fit) and the picture or video sits in the middle, whole, at
// `scale` of the frame (the longer it is, the more of the frame it fills).
// The preview (components/admin/mockup/parts.tsx) places it with the same
// numbers, so what is seen is what is made.

/** How big the picture or video may be in the frame, as a share of it. */
export const FRAME_SCALE_MIN = 0.5;
export const FRAME_SCALE_MAX = 1;
export const FRAME_SCALE_START = 0.86;

/** Where a w x h picture goes so it covers a W x H frame, centred. */
export function coverBox(w: number, h: number, W: number, H: number) {
  const k = Math.max(W / Math.max(1, w), H / Math.max(1, h));
  const dw = w * k;
  const dh = h * k;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

/** Where a w x h picture goes, whole, inside `scale` of a W x H frame, centred. */
export function containBox(w: number, h: number, W: number, H: number, scale: number) {
  const s = Math.min(FRAME_SCALE_MAX, Math.max(FRAME_SCALE_MIN, scale));
  const k = Math.min((W * s) / Math.max(1, w), (H * s) / Math.max(1, h));
  const dw = w * k;
  const dh = h * k;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

type Source = CanvasImageSource & { width?: number; height?: number; displayWidth?: number; displayHeight?: number; videoWidth?: number; videoHeight?: number };
const sizeOf = (s: Source): [number, number] => [s.displayWidth || s.videoWidth || Number(s.width) || 1, s.displayHeight || s.videoHeight || Number(s.height) || 1];

/** Draws the background picture over the whole W x H frame, then the picture or video frame in the middle. */
export function drawFramed(
  g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  W: number,
  H: number,
  backdrop: CanvasImageSource,
  content: CanvasImageSource,
  scale: number,
) {
  const [bw, bh] = sizeOf(backdrop as Source);
  const [cw, ch] = sizeOf(content as Source);
  const b = coverBox(bw, bh, W, H);
  const c = containBox(cw, ch, W, H, scale);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H);
  g.drawImage(backdrop, b.x, b.y, b.w, b.h);
  g.drawImage(content, c.x, c.y, c.w, c.h);
}
