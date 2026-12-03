/**
 * The mockup library for the admin Cover tool lives on the admin's own
 * computer (Desktop/shemoqmedi-brand/mockups-lib), never on a server: the
 * mockups-design.com licence forbids uploading or sharing the mockups or any
 * editable copy. The browser reads the folder (File System Access API,
 * Chrome / Edge) and remembers it between visits in IndexedDB.
 *
 * Folder layout (made by shemoqmedi-brand/cover-studio/build_library.py):
 *   library.json                    { version, mockups: [{ id, label }] }
 *   <id>/recipe.json                MockupRecipe (lib/mockup/compose.ts)
 *   <id>/thumb.jpg                  small card image for the scene list
 *   <id>/scene.webp                 the scene, white screen on a white background
 *   <id>/screen.webp                how much the screenshot shows, in the screen's box
 *   <id>/bgk.webp                   how much the background colour shows (optional)
 *
 * Only the list and the thumbnails load up front; a scene's full images load
 * when it is picked, and only the last two picked stay in memory (a scene is
 * about 100 MB decoded).
 */
import type { MockupLayers, MockupRecipe } from "./compose";

export type LoadedMockup = {
  recipe: MockupRecipe;
  thumb: string;
  /** The scene's full images, read from the folder on first use. */
  load: () => Promise<MockupLayers>;
};

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: "read" }) => Promise<PermissionState>;
};

const DB = "shemoqmedi-mockups";
const STORE = "handles";
const KEY = "library";

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = run(open.result.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    };
  });
}

/** True when this browser can open a local folder (Chrome, Edge). */
export function canOpenFolders() {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** The folder picked last time, if the browser still has it. */
export async function savedFolder(): Promise<DirHandle | null> {
  try {
    return ((await idb("readonly", (s) => s.get(KEY))) as DirHandle | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Asks for the mockup folder (needs a click). */
export async function pickFolder(): Promise<DirHandle> {
  const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  const dir = await picker({ id: "shemoqmedi-mockups", mode: "read" });
  await idb("readwrite", (s) => s.put(dir, KEY));
  return dir;
}

/** "granted" when the folder can be read now; "prompt" needs a click on Reconnect. */
export async function folderAccess(dir: DirHandle, ask = false): Promise<PermissionState> {
  if (!dir.queryPermission) return "granted";
  const now = await dir.queryPermission({ mode: "read" });
  if (now === "granted" || !ask || !dir.requestPermission) return now;
  return dir.requestPermission({ mode: "read" });
}

async function readFile(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

async function bitmap(file: File | null) {
  return file ? await createImageBitmap(file) : null;
}

// The scenes held in memory, most recent last. Older ones are closed.
const KEEP = 2;
const held: { key: object; drop: () => void }[] = [];

function hold(key: object, layers: MockupLayers, forget: () => void) {
  held.push({
    key,
    drop: () => {
      forget();
      for (const img of [layers.scene, layers.bgk, layers.screen]) (img as ImageBitmap | null)?.close?.();
    },
  });
  while (held.length > KEEP) held.shift()!.drop();
}

/** Reads the folder's list of scenes. Broken entries are skipped and named in `skipped`. */
export async function loadLibrary(dir: DirHandle): Promise<{ mockups: LoadedMockup[]; skipped: string[] }> {
  const index = await readFile(dir, "library.json");
  if (!index) throw new Error("That folder has no library.json. Pick the mockups-lib folder.");
  const list = JSON.parse(await index.text()) as { mockups: { id: string; label: string }[] };
  const mockups: LoadedMockup[] = [];
  const skipped: string[] = [];
  for (const entry of list.mockups) {
    try {
      const sub = await dir.getDirectoryHandle(entry.id);
      const recipeFile = await readFile(sub, "recipe.json");
      if (!recipeFile) throw new Error("missing recipe");
      const recipe = JSON.parse(await recipeFile.text()) as MockupRecipe;
      if (recipe.format !== 2) throw new Error("old format");
      const thumbFile = await readFile(sub, "thumb.jpg");
      if (!thumbFile) throw new Error("missing thumbnail");
      const key = {};
      let layers: Promise<MockupLayers> | null = null;
      mockups.push({
        recipe,
        thumb: URL.createObjectURL(thumbFile),
        load: () => {
          if (layers) {
            // Picked again: it becomes the most recent.
            const i = held.findIndex((h) => h.key === key);
            if (i >= 0) held.push(held.splice(i, 1)[0]);
            return layers;
          }
          layers = (async () => {
            const scene = await bitmap(await readFile(sub, "scene.webp"));
            const screen = await bitmap(await readFile(sub, "screen.webp"));
            if (!scene || !screen) throw new Error(`${entry.label}: its scene files are missing. Rebuild the mockup folder.`);
            const bgk = recipe.background ? await bitmap(await readFile(sub, "bgk.webp")) : null;
            const out: MockupLayers = { recipe, scene, bgk, screen };
            hold(key, out, () => {
              layers = null;
            });
            return out;
          })().catch((err) => {
            layers = null;
            throw err;
          });
          return layers;
        },
      });
    } catch {
      skipped.push(entry.label || entry.id);
    }
  }
  return { mockups, skipped };
}

/** A screenshot as an image the renderer can use (needs CORS, which ImageKit and Convex allow). */
export async function loadShot(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`Could not load the screenshot (${res.status}).`);
  return createImageBitmap(await res.blob());
}

/**
 * A stand-in screenshot shaped exactly like the scene's screen, saying which
 * screenshot fits it: for previewing a scene before any image is added.
 */
export function placeholderShot(recipe: MockupRecipe): OffscreenCanvas {
  const [iw, ih] = recipe.inner;
  const k = 1400 / Math.max(iw, ih);
  const w = Math.round(iw * k);
  const h = Math.round(ih * k);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const unit = Math.min(w, h);
  ctx.fillStyle = "#f4f1ea";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#ff4d00";
  ctx.lineWidth = Math.max(4, unit / 90);
  const inset = unit / 14;
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  const best = bestShot(recipe);
  ctx.fillStyle = "#0a0a0a";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const title = placeholderTitle(recipe);
  const titleFont = (px: number) => `600 ${px}px Inter, "Helvetica Neue", Arial, sans-serif`;
  let titleSize = Math.round(unit / 9);
  ctx.font = titleFont(titleSize);
  // A narrow poster has less room than a screen: the title shrinks to stay inside the frame.
  const room = w - inset * 4;
  const wide = ctx.measureText(title).width;
  if (wide > room) {
    titleSize = Math.floor((titleSize * room) / wide);
    ctx.font = titleFont(titleSize);
  }
  ctx.fillText(title, w / 2, h / 2 - unit / 12);
  ctx.font = `500 ${Math.round(unit / 17)}px Inter, "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText(best.size, w / 2, h / 2 + unit / 14);
  ctx.fillStyle = "rgba(10, 10, 10, 0.6)";
  ctx.font = `500 ${Math.round(unit / 24)}px Inter, "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText(best.ratio, w / 2, h / 2 + unit / 6.2);
  return canvas;
}

/** The shape of a 3.5 x 2 in business card, the print size the card scenes use. */
const CARD = 3.5 / 2;

/**
 * What the placeholder asks for: a business card or a poster takes a design
 * (a logo card, a poster made for the post), a screen takes a screenshot.
 */
export function placeholderTitle(recipe: Pick<MockupRecipe, "id">): string {
  const kind = sceneKind(recipe.id);
  return kind === "card" ? "Your card design" : kind === "poster" ? "Your poster design" : "Your screenshot";
}

/** A ratio people know: 16:9, 16:10, A-size (1:1.41), square, phone, business card, or the plain number. */
export function ratioName(r: number) {
  const known: [number, string][] = [
    [1, "square 1:1"],
    [16 / 9, "16:9"],
    [16 / 10, "16:10"],
    [3 / 2, "3:2"],
    [Math.SQRT2, "A-size landscape"],
    [1 / Math.SQRT2, "A-size portrait"],
    [9 / 19.5, "phone"],
    [CARD, "business card 3.5 × 2"],
  ];
  // The closest known shape within 4 %: 1.75 is a card, not 16:9.
  const err = (v: number) => Math.abs(r - v) / v;
  const hit = known.filter(([v]) => err(v) < 0.04).sort((a, b) => err(a[0]) - err(b[0]))[0];
  return hit ? hit[1] : r >= 1 ? `${r.toFixed(2)}:1` : `1:${(1 / r).toFixed(2)}`;
}

export type SceneKindId = "laptop" | "desktop" | "monitor" | "tablet" | "phone" | "stage" | "poster" | "card" | "other";

export type SceneKind = {
  id: SceneKindId;
  /** The folder's name in the scene picker. */
  label: string;
  /** What this kind's scene labels start with ("Laptop · front, on stone"); dropped inside its folder. */
  nouns: readonly string[];
};

/**
 * The scene picker's folders, in the order it shows them. A scene's kind is
 * its recipe id's prefix ("laptop-front" is a laptop); anything else is Other.
 */
export const SCENE_KINDS: readonly SceneKind[] = [
  { id: "laptop", label: "Laptops", nouns: ["Laptop"] },
  { id: "desktop", label: "Desktops", nouns: ["Desktop"] },
  { id: "monitor", label: "Monitors", nouns: ["Desktop monitor", "Monitor"] },
  { id: "tablet", label: "Tablets", nouns: ["Tablet"] },
  { id: "phone", label: "Phones", nouns: ["Phone"] },
  { id: "stage", label: "Stage screens", nouns: ["Stage screen"] },
  { id: "poster", label: "Posters", nouns: ["Poster"] },
  { id: "card", label: "Business cards", nouns: ["Business card"] },
  { id: "other", label: "Other", nouns: [] },
];

/** A scene's kind, from its recipe id's prefix ("phone-front" is a phone); "other" when none fits. */
export function sceneKind(id: string): SceneKindId {
  const low = id.toLowerCase();
  return SCENE_KINDS.find((k) => k.id !== "other" && low.startsWith(`${k.id}-`))?.id ?? "other";
}

/**
 * The scenes by kind, in SCENE_KINDS order. Each kind keeps the folder's own
 * order; kinds without a scene are left out.
 */
export function groupScenes<T extends { recipe: { id: string } }>(mockups: readonly T[]): { kind: SceneKind; items: T[] }[] {
  return SCENE_KINDS.map((kind) => ({ kind, items: mockups.filter((m) => sceneKind(m.recipe.id) === kind.id) })).filter((g) => g.items.length > 0);
}

/**
 * A scene's name inside its kind's folder: "Laptop · front, on stone" is
 * "Front, on stone" under Laptops. A label that names something else
 * ("Poster stand · angled" under Posters) stays whole.
 */
export function sceneShortLabel(label: string, kind: SceneKindId): string {
  const cut = label.indexOf(" · ");
  if (cut < 0) return label;
  const head = label.slice(0, cut).trim().toLowerCase();
  const nouns = SCENE_KINDS.find((k) => k.id === kind)?.nouns ?? [];
  if (!nouns.some((n) => n.toLowerCase() === head)) return label;
  const rest = label.slice(cut + 3).trim();
  return rest ? rest[0].toUpperCase() + rest.slice(1) : label;
}

/** Business card scenes take a card design (a logo, a studio's card), not a screenshot. */
export function isCardScene(recipe: MockupRecipe) {
  return recipe.id.startsWith("card-");
}

/**
 * The screenshot that fills this scene's screen exactly: its shape, and a
 * size that stays sharp in the 2560 x 1440 cover. "Full width" scenes also
 * take a taller (full-page) screenshot; it is cut at the bottom.
 */
export function bestShot(recipe: MockupRecipe): { size: string; ratio: string } {
  const [w, h] = recipe.inner;
  const r = w / h;
  const width = r < 0.6 ? Math.min(1320, w) : r < 1 ? 1240 : r > 2 ? 2560 : 1440;
  return { size: `${width} × ${Math.round(width / r)}`, ratio: ratioName(r) };
}
