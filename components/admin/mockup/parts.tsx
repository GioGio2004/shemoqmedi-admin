"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ZOOM_MAX, ZOOM_OUT_MIN, createMockupRenderer, type MockupLayers, type MockupRenderer, type MockupView } from "@/lib/mockup/compose";
import {
  bestShot,
  canOpenFolders,
  folderAccess,
  loadLibrary,
  loadShot,
  pickFolder,
  savedFolder,
  type LoadedMockup,
} from "@/lib/mockup/library";
import { ColorField } from "./ColorPicker";

/** How a mockup was made: the scene and the framing (convex/lib/mockup.ts vMockup). */
export type MockupSettings = MockupView & { scene: string };

export type FolderState = "loading" | "unsupported" | "none" | "reconnect" | "ready";

// Sharp on high-density screens too (the preview box is about 930 px wide).
export const PREVIEW_W = 1920;
export const PREVIEW_H = 1080;
// Fixed colours: the preview frame stays dark in both admin themes.
const FRAME_BG = "#0a0a0a";
const FRAME_INK = "rgba(244, 241, 234, 0.72)";

const DEVICE_COLOURS = [
  { hex: "#101010", name: "Black" },
  { hex: "#3a3a3d", name: "Graphite" },
  { hex: "#c9ccd1", name: "Silver" },
  { hex: "#f4f1ea", name: "Off-white" },
  { hex: "#ff4d00", name: "Orange" },
];
// The screen's edge: black and white glass first, then the device colours.
const EDGE_COLOURS = [{ hex: "#ffffff", name: "White" }, ...DEVICE_COLOURS];

/** A scene's starting framing. The scene decides the fit: devices full width, posters fill. */
export function defaultsFor(m: LoadedMockup, keep?: Partial<MockupView>): MockupView {
  return {
    zoom: m.recipe.defaults.zoom,
    panX: m.recipe.defaults.panX,
    panY: m.recipe.defaults.panY,
    focusX: keep?.focusX ?? 0.5,
    focusY: keep?.focusY ?? 0,
    spill: keep?.spill ?? true,
    fit: m.recipe.defaults.fit ?? "width",
    // A chosen background or device colour carries over to the next scene that has one.
    ...(m.recipe.background && keep?.bg ? { bg: keep.bg } : {}),
    ...(m.recipe.tint && keep?.tint ? { tint: keep.tint } : {}),
    ...(m.recipe.bezel && keep?.bezel ? { bezel: keep.bezel } : {}),
  };
}

/** The local mockup folder: remembered between visits, reconnected with a click. */
export function useMockupLibrary() {
  const [folder, setFolder] = useState<FolderState>("loading");
  const [mockups, setMockups] = useState<LoadedMockup[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      if (!canOpenFolders()) return setFolder("unsupported");
      const dir = await savedFolder();
      if (!dir) return live && setFolder("none");
      if ((await folderAccess(dir)) !== "granted") return live && setFolder("reconnect");
      const lib = await loadLibrary(dir);
      if (!live) return;
      setMockups(lib.mockups);
      setSkipped(lib.skipped);
      setFolder("ready");
    })().catch((err) => {
      if (!live) return;
      setProblem((err as Error).message);
      setFolder("none");
    });
    return () => {
      live = false;
    };
  }, []);

  const choose = useCallback(async (reconnect: boolean) => {
    setProblem(null);
    try {
      const dir = reconnect ? await savedFolder() : await pickFolder();
      if (!dir) return setFolder("none");
      if ((await folderAccess(dir, true)) !== "granted") return setFolder("reconnect");
      setFolder("loading");
      const lib = await loadLibrary(dir);
      setMockups(lib.mockups);
      setSkipped(lib.skipped);
      setFolder("ready");
    } catch (err) {
      if ((err as DOMException).name === "AbortError") return;
      setProblem((err as Error).message);
      setFolder("none");
    }
  }, []);

  return { folder, mockups, skipped, problem, choose };
}

export type MockupLibrary = ReturnType<typeof useMockupLibrary>;

/** An image (URL or local blob: URL) decoded for the renderer. */
export function useShot(url: string | null) {
  const [shot, setShot] = useState<{ url: string; bmp: ImageBitmap } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    loadShot(url)
      .then((bmp) => live && setShot({ url, bmp }))
      .catch((err) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
  }, [url]);
  return { shot: shot && shot.url === url ? shot.bmp : null, error };
}

/**
 * A video (an R2 URL or a local blob: URL) playing muted on a loop, for the
 * live preview: its current frame is the screen's picture. R2 sends the CORS
 * headers the admin and Studio need to draw it; another site's video would
 * fail to draw (`error`).
 */
export function useVideoShot(url: string | null) {
  const [state, setState] = useState<{ url: string; video: HTMLVideoElement } | null>(null);
  const [error, setError] = useState<{ url: string; message: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    let live = true;
    const ready = () => {
      if (!live) return;
      setState({ url, video });
      video.play().catch(() => {});
    };
    const failed = () => live && setError({ url, message: "The video could not be loaded for the preview." });
    video.addEventListener("loadeddata", ready, { once: true });
    video.addEventListener("error", failed, { once: true });
    video.src = url;
    return () => {
      live = false;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [url]);
  return { video: state && state.url === url ? state.video : null, error: error && error.url === url ? error.message : null };
}

/** A scene's full images, loaded when it is picked. */
export function useLayers(mockup: LoadedMockup | null) {
  const [state, setState] = useState<{ id: string; layers: MockupLayers } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!mockup) return;
    let live = true;
    mockup
      .load()
      .then((layers) => live && setState({ id: mockup.recipe.id, layers }))
      .catch((err) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
  }, [mockup]);
  return { layers: state && mockup && state.id === mockup.recipe.id ? state.layers : null, error };
}

/**
 * The live preview: the mockup (WebGL), or the original screenshot when no
 * scene is picked. It sticks to the top of the panel while the controls scroll.
 */
export function MockupPreview({
  layers,
  shot,
  view,
  originalUrl,
  originalIsVideo = false,
  message,
  size,
  children,
}: {
  layers: MockupLayers | null;
  /** The screenshot, or a placeholder canvas when a scene is previewed without one. */
  shot: TexImageSource | null;
  view: MockupView | null;
  /** Shown instead of a mockup ("Original screenshot" picked). */
  originalUrl?: string | null;
  /** The original is a video (shown playing instead of a picture). */
  originalIsVideo?: boolean;
  message: string;
  /** The picture's shape in px (the Studio's post shapes). Missing: the 16:9 listing cover. */
  size?: { width: number; height: number };
  /** Drawn over the picture, in the same box (the Studio's award badge). */
  children?: React.ReactNode;
}) {
  const width = size?.width ?? PREVIEW_W;
  const height = size?.height ?? PREVIEW_H;
  const renderer = useRef<MockupRenderer | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // One renderer for the canvas's life (React may attach the canvas twice in dev).
  const attachCanvas = useCallback((el: HTMLCanvasElement | null) => {
    if (!el) return;
    try {
      renderer.current = createMockupRenderer(el);
    } catch (err) {
      setProblem((err as Error).message);
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, []);

  useEffect(() => {
    const r = renderer.current;
    if (!r || !layers || !shot || !view) return;
    const draw = (keepFill: boolean) => {
      try {
        r.setShot(shot, { keepFill });
        r.setScene(layers);
        r.render(width, height, view);
        setDrawn(true);
        return true;
      } catch (err) {
        setProblem((err as Error).message);
        return false;
      }
    };
    // A playing video: every new frame is drawn into the scene (the bottom colour comes from its first one).
    if (shot instanceof HTMLVideoElement) {
      let raf = 0;
      let last = -1;
      let drawnOnce = false;
      const tick = () => {
        if (shot.readyState >= 2 && shot.currentTime !== last) {
          last = shot.currentTime;
          if (!draw(drawnOnce)) return;
          drawnOnce = true;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    const frame = requestAnimationFrame(() => draw(false));
    return () => cancelAnimationFrame(frame);
  }, [layers, shot, view, width, height]);

  const showCanvas = !originalUrl && drawn && !!layers && !!shot && !!view;
  return (
    <div className="grid gap-2">
      <div className="relative mx-auto w-full overflow-hidden rounded-2xl" style={{ aspectRatio: `${width} / ${height}`, maxWidth: `calc(72dvh * ${width / height})`, background: FRAME_BG }}>
        <canvas
          ref={attachCanvas}
          width={width}
          height={height}
          className="absolute inset-0 size-full"
          style={{ opacity: showCanvas ? 1 : 0 }}
          aria-label="Mockup preview"
        />
        {originalUrl &&
          (originalIsVideo ? (
            <video src={originalUrl} muted loop autoPlay playsInline className="absolute inset-0 size-full object-contain" aria-label="Original video" />
          ) : (
            <img src={originalUrl} alt="Original screenshot" className="absolute inset-0 size-full object-contain" />
          ))}
        {!originalUrl && !showCanvas && (
          <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm" style={{ color: FRAME_INK }}>
            {message}
          </p>
        )}
        {children}
      </div>
      {problem && (
        <p role="alert" className="text-xs font-medium">
          {problem}
        </p>
      )}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const id = `mockup-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="admin-eyebrow">
          {label}
        </label>
        <span className="font-mono text-[11px] opacity-60">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </div>
  );
}

/**
 * Connect the folder, pick a scene (each card says which screenshot fits it
 * best), frame it. `allowOriginal` adds "Original screenshot" (no mockup).
 */
export function SceneControls({
  lib,
  sceneId,
  onScene,
  view,
  onView,
  allowOriginal = false,
  zoomOut = false,
}: {
  lib: MockupLibrary;
  sceneId: string | null;
  onScene: (m: LoadedMockup | null) => void;
  view: MockupView | null;
  onView: (patch: Partial<MockupView>) => void;
  allowOriginal?: boolean;
  /** Lets a scene whose background reaches every edge (recipe.extend) be zoomed out past its photo (post shapes taller than the scene). */
  zoomOut?: boolean;
}) {
  const scene = lib.mockups.find((m) => m.recipe.id === sceneId) ?? null;
  const stage = (scene?.recipe.spill?.length ?? 0) > 0;

  if (lib.folder === "unsupported") {
    return <p className="text-sm">This browser can&apos;t open local folders. Use Chrome or Edge on your computer.</p>;
  }
  if (lib.folder === "loading") return <p className="text-sm opacity-60">Reading the mockup folder…</p>;
  if (lib.folder !== "ready") {
    return (
      <div className="grid gap-3">
        <p className="text-sm leading-relaxed">
          {lib.folder === "none"
            ? "Once per browser: pick Desktop › shemoqmedi-brand › mockups-lib. The mockups stay on your computer (their licence forbids uploading them)."
            : "The browser needs your OK to read the mockup folder again."}
        </p>
        <button type="button" className="admin-button" onClick={() => lib.choose(lib.folder === "reconnect")}>
          {lib.folder === "none" ? "Choose mockup folder" : "Reconnect mockup folder"}
        </button>
        {lib.problem && (
          <p role="alert" className="text-xs font-medium">
            {lib.problem}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid content-start gap-6">
      <div className="grid gap-2">
        <div className="flex items-baseline justify-between">
          <p className="admin-eyebrow">Scene · {lib.mockups.length}</p>
          <button type="button" className="admin-text-link min-h-0" onClick={() => lib.choose(false)}>
            Change folder
          </button>
        </div>
        <ul className="grid grid-cols-2 gap-2">
          {allowOriginal && (
            <li>
              <button
                type="button"
                onClick={() => onScene(null)}
                aria-pressed={sceneId === null}
                className={`grid h-full w-full content-start gap-1 rounded-xl border p-1.5 text-left text-[11px] leading-snug ${
                  sceneId === null ? "border-[var(--foreground)]" : "border-[var(--line)]"
                }`}
              >
                <span className="grid aspect-[4/3] w-full place-items-center rounded-lg border border-dashed border-[var(--line)] text-xs opacity-70">
                  No mockup
                </span>
                <span>Original screenshot</span>
              </button>
            </li>
          )}
          {lib.mockups.map((m) => {
            const best = bestShot(m.recipe);
            return (
              <li key={m.recipe.id}>
                <button
                  type="button"
                  onClick={() => onScene(m)}
                  aria-pressed={m.recipe.id === sceneId}
                  className={`grid w-full gap-1 rounded-xl border p-1.5 text-left text-[11px] leading-snug ${
                    m.recipe.id === sceneId ? "border-[var(--foreground)]" : "border-[var(--line)]"
                  }`}
                >
                  <img src={m.thumb} alt="" loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-lg object-cover" />
                  <span>{m.recipe.label}</span>
                  <span className="font-mono text-[10px] opacity-60">
                    Best: {best.size} · {best.ratio}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {lib.skipped.length > 0 && <p className="text-xs opacity-60">Skipped (files missing): {lib.skipped.join(", ")}</p>}
      </div>

      {scene?.recipe.background && view && (
        <ColorField label="Background colour" value={view.bg} fallback={scene.recipe.background.default} onChange={(bg) => onView({ bg })} />
      )}
      {scene?.recipe.tint && view && (
        <ColorField
          label={scene.recipe.tint.label}
          value={view.tint}
          fallback={scene.recipe.tint.ref}
          onChange={(tint) => onView({ tint })}
          swatches={DEVICE_COLOURS}
        />
      )}
      {scene?.recipe.bezel && view && (
        <ColorField
          label="Screen edge colour"
          value={view.bezel}
          fallback={scene.recipe.bezel.ref}
          onChange={(bezel) => onView({ bezel })}
          swatches={EDGE_COLOURS}
        />
      )}

      {scene && view && (
        <div className="grid gap-4">
          <p className="admin-eyebrow">Framing</p>
          <Slider label="Zoom" value={view.zoom} min={zoomOut && scene.recipe.extend ? ZOOM_OUT_MIN : 1} max={ZOOM_MAX} step={0.01} onChange={(zoom) => onView({ zoom })} format={(v) => `${v.toFixed(2)}×`} />
          <Slider label="Left / right" value={view.panX} min={0} max={1} step={0.01} onChange={(panX) => onView({ panX })} />
          <Slider label="Up / down" value={view.panY} min={0} max={1} step={0.01} onChange={(panY) => onView({ panY })} />
          <p className="admin-eyebrow mt-2">Screenshot on the screen</p>
          <div role="group" aria-label="How the screenshot fits the screen" className="flex flex-wrap gap-2">
            {(
              [
                ["width", "Full width"],
                ["fill", "Fill the screen"],
              ] as const
            ).map(([fit, label]) => (
              <button
                key={fit}
                type="button"
                aria-pressed={view.fit === fit}
                onClick={() => onView({ fit })}
                className="admin-status min-h-0"
                data-status={view.fit === fit ? "in_voting" : undefined}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs leading-relaxed opacity-60">
            {view.fit === "width"
              ? "Never crops the sides: the page shows edge to edge and is cut at the bottom, like a browser window."
              : "Covers the whole screen; a screenshot of another shape loses some of its edges."}
          </p>
          {view.fit === "fill" && (
            <Slider label="Screen left / right" value={view.focusX} min={0} max={1} step={0.01} onChange={(focusX) => onView({ focusX })} />
          )}
          <Slider
            label={view.fit === "width" ? "Scroll the page" : "Screen top / bottom"}
            value={view.focusY}
            min={0}
            max={1}
            step={0.01}
            onChange={(focusY) => onView({ focusY })}
          />
          {stage && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={view.spill} onChange={(e) => onView({ spill: e.target.checked })} />
              Screen light on the room
            </label>
          )}
          <button type="button" className="admin-text-link min-h-0 justify-self-start" onClick={() => onView(defaultsFor(scene, view))}>
            Reset framing
          </button>
        </div>
      )}
    </div>
  );
}
