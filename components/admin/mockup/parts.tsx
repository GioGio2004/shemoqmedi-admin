"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ZOOM_MAX, ZOOM_OUT_MIN, createMockupRenderer, type MockupLayers, type MockupRenderer, type MockupView } from "@/lib/mockup/compose";
import {
  bestShot,
  canOpenFolders,
  folderAccess,
  groupScenes,
  loadLibrary,
  loadShot,
  pickFolder,
  savedFolder,
  sceneKind,
  sceneShortLabel,
  type LoadedMockup,
  type SceneKindId,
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
  frame = null,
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
  /** The original set whole in the middle of a background picture, at `scale` of the frame (lib/mockup/framed.ts). */
  frame?: { url: string; scale: number } | null;
}) {
  const width = size?.width ?? PREVIEW_W;
  const height = size?.height ?? PREVIEW_H;
  const renderer = useRef<MockupRenderer | null>(null);
  // The scene's background picture, when one is picked (drawn once it is loaded).
  const backdrop = useShot(view?.bgImage ?? null).shot;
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
        r.setBackdrop(view.bgImage ? backdrop : null);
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
  }, [layers, shot, view, width, height, backdrop]);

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
        {originalUrl && frame && (
          <div className="absolute inset-0 overflow-hidden bg-white">
            <img src={frame.url} alt="" className="absolute inset-0 size-full object-cover" />
            {/* Whole, in the middle, inside `scale` of the frame: containBox in lib/mockup/framed.ts. */}
            <div className="absolute" style={{ inset: `${((1 - frame.scale) / 2) * 100}%` }}>
              {originalIsVideo ? (
                <video src={originalUrl} muted loop autoPlay playsInline className="size-full object-contain" aria-label="Original video" />
              ) : (
                <img src={originalUrl} alt="Original screenshot" className="size-full object-contain" />
              )}
            </div>
          </div>
        )}
        {originalUrl &&
          !frame &&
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

/*
 * The scene controls below are shared by the admin Cover tool (Tailwind and
 * admin-* classes) and the Studio, where components/studio/create/
 * PictureEditor.tsx wraps them in .st-mock and app/studio/screens/create.css
 * restyles them through the mk-* classes. Keep those classes when changing
 * the markup: they are the Studio's hooks.
 */

/** A two-way choice in the scene controls. */
export type MockupChoice = {
  /** Its accessible name. */
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  /** Full width, the options equal. */
  block?: boolean;
};

/** An on / off setting in the scene controls. */
export type MockupToggle = { label: string; checked: boolean; onChange: (checked: boolean) => void };

/** The host app's own controls (the Studio's segmented control and switch). Left out: the admin's. */
export type MockupUi = { choice?: (p: MockupChoice) => ReactNode; toggle?: (p: MockupToggle) => ReactNode };

function Choice({ label, value, options, onChange }: MockupChoice) {
  return (
    <div role="group" aria-label={label} className="mk-seg flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className="admin-status min-h-0"
          data-status={value === o.value ? "in_voting" : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, checked, onChange }: MockupToggle) {
  return (
    <label className="mk-toggle flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// How the scene list shows: in folders by kind (the default) or all at once. Kept per browser.
type SceneList = "folders" | "all";
const LIST_KEY = "mockup-scene-list";
const listListeners = new Set<() => void>();
let listChoice: SceneList | null = null;

function readList(): SceneList {
  if (listChoice) return listChoice;
  try {
    return localStorage.getItem(LIST_KEY) === "all" ? "all" : "folders";
  } catch {
    return "folders";
  }
}

function subscribeList(changed: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== LIST_KEY) return;
    listChoice = null;
    changed();
  };
  listListeners.add(changed);
  window.addEventListener("storage", onStorage);
  return () => {
    listListeners.delete(changed);
    window.removeEventListener("storage", onStorage);
  };
}

function chooseList(next: SceneList) {
  listChoice = next;
  try {
    localStorage.setItem(LIST_KEY, next);
  } catch {
    // Storage blocked (private browsing): the choice lasts this visit.
  }
  listListeners.forEach((changed) => changed());
}

/** Read on the client only: the server render and hydration say "folders", so they always match. */
function useSceneList() {
  return useSyncExternalStore<SceneList>(subscribeList, readList, () => "folders");
}

const percent = (v: number) => `${Math.round(v * 100)}%`;

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = percent,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const id = useId();
  const shown = format(value);
  // How far along the track the value is: the Studio fills the track up to it.
  const fill = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <div className="mk-slider grid gap-1">
      <div className="mk-slider-head flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="mk-slider-label admin-eyebrow">
          {label}
        </label>
        <span className="mk-slider-value font-mono text-[11px] opacity-60" aria-hidden="true">
          {shown}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={shown}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mk-range w-full"
        style={{ "--mk-fill": `${fill}%` } as CSSProperties}
      />
    </div>
  );
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg className="mk-chevron shrink-0" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" style={back ? { transform: "scaleX(-1)" } : undefined}>
      <path d="M1.5 1.5 6.5 7l-5 5.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Check({ inline = false }: { inline?: boolean }) {
  return (
    <span
      className={`mk-check grid size-5 shrink-0 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)] ${
        inline ? "mk-check-inline" : "absolute top-1.5 right-1.5"
      }`}
      aria-hidden="true"
    >
      <svg width="10" height="10" viewBox="0 0 12 12">
        <path d="M2.5 6.3 5 8.7l4.5-5.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** "No scene": a plain picture. */
function PictureGlyph() {
  return (
    <svg className="mk-glyph" width="24" height="18" viewBox="0 0 24 18" aria-hidden="true">
      <rect x=".75" y=".75" width="22.5" height="16.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="m4.5 13.5 4.5-4.5 3 3 2.5-2.5 5 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A full-width row: a folder of scenes, or "Original". */
function Row({
  thumb,
  title,
  meta,
  onClick,
  pressed,
  chevron = false,
  kind,
}: {
  thumb: ReactNode;
  title: string;
  meta: ReactNode;
  onClick: () => void;
  /** A choice (Original): drawn as picked. Left out for a folder, which opens. */
  pressed?: boolean;
  chevron?: boolean;
  kind?: SceneKindId;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      data-kind={kind}
      className={`mk-row flex w-full items-center gap-3 rounded-xl border p-1.5 pr-3 text-left ${pressed ? "border-[var(--foreground)]" : "border-[var(--line)]"}`}
    >
      <span className="mk-row-thumb relative grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-raised)]">{thumb}</span>
      <span className="mk-row-text grid min-w-0 flex-1 gap-0.5">
        <span className="mk-row-title truncate text-sm">{title}</span>
        <span className="mk-row-meta truncate text-[11px] opacity-60">{meta}</span>
      </span>
      {pressed && <Check inline />}
      {chevron && <Chevron />}
    </button>
  );
}

/** A scene card: its picture, its name and the screenshot that fits it best. */
function SceneTile({ m, kind, on, onPick }: { m: LoadedMockup; kind: SceneKindId; on: boolean; onPick: () => void }) {
  const best = bestShot(m.recipe);
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-pressed={on}
        title={m.recipe.label}
        className={`mk-tile grid h-full w-full content-start gap-1 rounded-xl border p-1.5 text-left text-[11px] leading-snug ${
          on ? "border-[var(--foreground)]" : "border-[var(--line)]"
        }`}
      >
        <span className="mk-thumb relative block overflow-hidden rounded-lg">
          <img src={m.thumb} alt="" loading="lazy" decoding="async" className="block aspect-[4/3] w-full object-cover" />
          {on && <Check />}
        </span>
        <span className="mk-tile-label">{sceneShortLabel(m.recipe.label, kind)}</span>
        <span className="mk-tile-meta font-mono text-[10px] opacity-60">
          Best: {best.size} · {best.ratio}
        </span>
      </button>
    </li>
  );
}

/**
 * Connect the folder, pick a scene (each card says which screenshot fits it
 * best), colour it, frame it. Scenes show in folders by kind (Laptops,
 * Phones…) or all at once. `allowOriginal` adds "Original" (no mockup).
 */
export function SceneControls({
  lib,
  sceneId,
  onScene,
  view,
  onView,
  allowOriginal = false,
  zoomOut = false,
  ui,
  backgroundExtra,
}: {
  lib: MockupLibrary;
  sceneId: string | null;
  onScene: (m: LoadedMockup | null) => void;
  view: MockupView | null;
  onView: (patch: Partial<MockupView>) => void;
  allowOriginal?: boolean;
  /** Lets a scene whose background reaches every edge (recipe.extend) be zoomed out past its photo (post shapes taller than the scene). */
  zoomOut?: boolean;
  /** The host app's own segmented control and switch (the Studio's). */
  ui?: MockupUi;
  /** Under the background colour, on scenes that have one: the Studio's background picture. */
  backgroundExtra?: ReactNode;
}) {
  const uid = useId();
  const list = useSceneList();
  const groups = useMemo(() => groupScenes(lib.mockups), [lib.mockups]);

  // The open folder: the picked scene's own whenever the scene changes (another picture, another scene).
  const [openKind, setOpenKind] = useState<SceneKindId | null>(() => (sceneId ? sceneKind(sceneId) : null));
  const [seenScene, setSeenScene] = useState(sceneId);
  if (seenScene !== sceneId) {
    setSeenScene(sceneId);
    if (sceneId) setOpenKind(sceneKind(sceneId));
  }

  // Opening or leaving a folder replaces the button that was pressed: focus goes to its counterpart.
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    const el = target ? box.current?.querySelector<HTMLElement>(target) : null;
    if (!el) return;
    // The new list can be shorter than the old one: bring the focused button into view (only as far as needed).
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
  }, [openKind]);

  const scene = lib.mockups.find((m) => m.recipe.id === sceneId) ?? null;
  const stage = (scene?.recipe.spill?.length ?? 0) > 0;
  const choice = (p: MockupChoice) => (ui?.choice ? ui.choice(p) : <Choice {...p} />);
  const toggle = (p: MockupToggle) => (ui?.toggle ? ui.toggle(p) : <Toggle {...p} />);

  const sceneHead = (extra?: ReactNode) => (
    <div className="mk-head flex flex-wrap items-center justify-between gap-2">
      <h3 id={`${uid}-scene`} className="mk-title admin-eyebrow">
        Scene
        {lib.folder === "ready" && <span className="mk-count"> · {lib.mockups.length}</span>}
      </h3>
      {extra}
    </div>
  );

  if (lib.folder !== "ready") {
    return (
      <div className="mk grid content-start gap-6">
        <section className="mk-sec grid gap-3" aria-labelledby={`${uid}-scene`}>
          {sceneHead()}
          {lib.folder === "unsupported" ? (
            <p className="mk-note text-sm">This browser can&apos;t open local folders. Use Chrome or Edge on your computer.</p>
          ) : lib.folder === "loading" ? (
            <p className="mk-note text-sm opacity-60">Reading the mockup folder…</p>
          ) : (
            <>
              <p className="mk-note text-sm leading-relaxed">
                {lib.folder === "none"
                  ? "Once per browser: pick Desktop › shemoqmedi-brand › mockups-lib. The mockups stay on your computer (their licence forbids uploading them)."
                  : "The browser needs your OK to read the mockup folder again."}
              </p>
              <button type="button" className="admin-button mk-connect" onClick={() => lib.choose(lib.folder === "reconnect")}>
                {lib.folder === "none" ? "Choose mockup folder" : "Reconnect mockup folder"}
              </button>
              {lib.problem && (
                <p role="alert" className="mk-alert text-xs font-medium">
                  {lib.problem}
                </p>
              )}
            </>
          )}
        </section>
      </div>
    );
  }

  const openGroup = list === "folders" && openKind ? (groups.find((g) => g.kind.id === openKind) ?? null) : null;
  const tiles = (items: LoadedMockup[], kind: SceneKindId) => (
    <ul className="mk-tiles grid grid-cols-2 gap-2">
      {items.map((m) => (
        <SceneTile key={m.recipe.id} m={m} kind={kind} on={m.recipe.id === sceneId} onPick={() => onScene(m)} />
      ))}
    </ul>
  );
  const fit = view?.fit ?? "fill";
  const tintLabel = scene?.recipe.tint ? scene.recipe.tint.label.replace(/\s+colou?r$/i, "") || scene.recipe.tint.label : "";
  const hasColours = !!scene && !!view && !!(scene.recipe.background || scene.recipe.tint || scene.recipe.bezel);

  return (
    <div ref={box} className="mk grid content-start gap-6">
      <section className="mk-sec grid gap-3" aria-labelledby={`${uid}-scene`}>
        {sceneHead(
          choice({
            label: "Show the scenes",
            value: list,
            options: [
              { value: "folders", label: "Folders" },
              { value: "all", label: "All" },
            ],
            onChange: (v) => chooseList(v === "all" ? "all" : "folders"),
          }),
        )}

        {allowOriginal && (
          <Row thumb={<PictureGlyph />} title="Original" meta="As it is, no scene" pressed={sceneId === null} onClick={() => onScene(null)} />
        )}

        {list === "all" ? (
          <div className="mk-groups grid gap-4">
            {groups.map(({ kind, items }) => (
              <div key={kind.id} className="mk-group grid gap-2">
                <h4 className="mk-kind admin-eyebrow">
                  {kind.label}
                  <span className="mk-count"> · {items.length}</span>
                </h4>
                {tiles(items, kind.id)}
              </div>
            ))}
          </div>
        ) : openGroup ? (
          <div className="mk-folder grid gap-2">
            <div className="mk-crumb flex items-center justify-between gap-2">
              <button
                type="button"
                className="mk-quiet mk-back admin-text-link min-h-0"
                onClick={() => {
                  refocus.current = `[data-kind="${openGroup.kind.id}"]`;
                  setOpenKind(null);
                }}
              >
                <Chevron back />
                Folders
              </button>
              <h4 className="mk-crumb-title text-xs opacity-60">
                {openGroup.kind.label}
                <span className="mk-count"> · {openGroup.items.length}</span>
              </h4>
            </div>
            {tiles(openGroup.items, openGroup.kind.id)}
          </div>
        ) : (
          <ul className="mk-rows grid gap-2" aria-label="Scene folders">
            {groups.map(({ kind, items }) => {
              const inUse = items.some((m) => m.recipe.id === sceneId);
              return (
                <li key={kind.id}>
                  <Row
                    kind={kind.id}
                    thumb={<img src={items[0].thumb} alt="" decoding="async" className="absolute inset-0 size-full object-cover" />}
                    title={kind.label}
                    meta={
                      <>
                        {items.length} {items.length === 1 ? "scene" : "scenes"}
                        {inUse && (
                          <>
                            {" · "}
                            <b className="mk-in-use font-medium">In use</b>
                          </>
                        )}
                      </>
                    }
                    chevron
                    onClick={() => {
                      refocus.current = ".mk-back";
                      setOpenKind(kind.id);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}

        <div className="mk-foot flex flex-wrap items-center justify-between gap-x-3">
          {lib.skipped.length > 0 && <p className="mk-note mk-skipped text-xs opacity-60">Skipped (files missing): {lib.skipped.join(", ")}</p>}
          <button type="button" className="mk-quiet admin-text-link min-h-0" onClick={() => lib.choose(false)}>
            Change mockup folder
          </button>
        </div>
      </section>

      {hasColours && scene && view && (
        <section className="mk-sec grid gap-3" aria-labelledby={`${uid}-colours`}>
          <div className="mk-head flex items-center justify-between gap-2">
            <h3 id={`${uid}-colours`} className="mk-title admin-eyebrow">
              Colours
            </h3>
          </div>
          <div className="mk-colors grid gap-3">
            {scene.recipe.background && (
              <ColorField label="Background" value={view.bg} fallback={scene.recipe.background.default} onChange={(bg) => onView({ bg })} />
            )}
            {scene.recipe.background && backgroundExtra}
            {scene.recipe.tint && (
              <ColorField label={tintLabel} value={view.tint} fallback={scene.recipe.tint.ref} onChange={(tint) => onView({ tint })} swatches={DEVICE_COLOURS} />
            )}
            {scene.recipe.bezel && (
              <ColorField label="Screen edge" value={view.bezel} fallback={scene.recipe.bezel.ref} onChange={(bezel) => onView({ bezel })} swatches={EDGE_COLOURS} />
            )}
          </div>
        </section>
      )}

      {scene && view && (
        <section className="mk-sec grid gap-4" aria-labelledby={`${uid}-framing`}>
          <div className="mk-head flex items-center justify-between gap-2">
            <h3 id={`${uid}-framing`} className="mk-title admin-eyebrow">
              Framing
            </h3>
            <button type="button" className="mk-quiet admin-text-link min-h-0" onClick={() => onView(defaultsFor(scene, view))}>
              Reset framing
            </button>
          </div>
          <Slider
            label="Zoom"
            value={view.zoom}
            min={zoomOut && scene.recipe.extend ? ZOOM_OUT_MIN : 1}
            max={ZOOM_MAX}
            step={0.01}
            onChange={(zoom) => onView({ zoom })}
            format={(v) => `${v.toFixed(2)}×`}
          />
          <Slider label="Left / right" value={view.panX} min={0} max={1} step={0.01} onChange={(panX) => onView({ panX })} />
          <Slider label="Up / down" value={view.panY} min={0} max={1} step={0.01} onChange={(panY) => onView({ panY })} />
        </section>
      )}

      {scene && view && (
        <section className="mk-sec grid gap-4" aria-labelledby={`${uid}-screen`}>
          <div className="mk-head flex items-center justify-between gap-2">
            <h3 id={`${uid}-screen`} className="mk-title admin-eyebrow">
              Screenshot on the screen
            </h3>
          </div>
          <div className="mk-fit grid gap-2">
            {choice({
              label: "How the screenshot fits the screen",
              value: fit,
              options: [
                { value: "width", label: "Full width" },
                { value: "fill", label: "Fill the screen" },
              ],
              onChange: (v) => onView({ fit: v === "width" ? "width" : "fill" }),
              block: true,
            })}
            <p className="mk-help text-xs leading-relaxed opacity-60">
              {fit === "width"
                ? "Never crops the sides: the page shows edge to edge and is cut at the bottom, like a browser window."
                : "Covers the whole screen; a screenshot of another shape loses some of its edges."}
            </p>
          </div>
          {fit === "fill" && <Slider label="Screen left / right" value={view.focusX} min={0} max={1} step={0.01} onChange={(focusX) => onView({ focusX })} />}
          <Slider
            label={fit === "width" ? "Scroll the page" : "Screen top / bottom"}
            value={view.focusY}
            min={0}
            max={1}
            step={0.01}
            onChange={(focusY) => onView({ focusY })}
          />
          {stage && toggle({ label: "Screen light on the room", checked: view.spill, onChange: (spill) => onView({ spill }) })}
        </section>
      )}
    </div>
  );
}
