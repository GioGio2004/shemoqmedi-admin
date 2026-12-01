"use client";

import { useMemo, useRef, useState } from "react";
import { renderMockupFile, type MockupView } from "@/lib/mockup/compose";
import { loadShot, placeholderShot, type LoadedMockup } from "@/lib/mockup/library";
import { checkFile } from "./MediaUpload";
import { showError } from "./Alerts";
import { StudioDialog } from "./MockupStudio";
import { MockupPreview, SceneControls, defaultsFor, useLayers, useMockupLibrary, useShot, type MockupSettings } from "./mockup/parts";

const IMAGE_TYPES = "image/png,image/jpeg,image/webp";

/** A finished mockup, waiting for "Create listing" to upload it. */
export type PendingMockup = { file: File; settings: MockupSettings; preview: string };

/** One screenshot of a new listing: the original, and (optionally) its mockup. */
export type Photo = {
  key: string;
  file: File;
  /** Local blob: URL of the original. */
  url: string;
  /** The scene and framing picked in the panel; null = the original is used. */
  settings: MockupSettings | null;
  /** The rendered mockup for `settings` (made when the panel's "Use" is pressed). */
  mockup: PendingMockup | null;
};

let seq = 0;
export function newPhoto(file: File): Photo {
  seq += 1;
  return { key: `${Date.now()}-${seq}`, file, url: URL.createObjectURL(file), settings: null, mockup: null };
}

const same = (a: MockupSettings | null, b: MockupSettings | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * "Add photos" for a new listing: the studio. Every scene of the local mockup
 * folder is on show from the start (each card says which screenshot fits it
 * best), and a scene can be previewed with a placeholder before any image is
 * added; the first screenshot added then lands in it. Add screenshots, order
 * them (the first is the cover), and give each one a scene or keep the original. "Use these images" renders the mockups (2560 x
 * 1440) and hands everything back to the form; nothing uploads until the
 * listing is created.
 */
export function PhotoStudio({
  initial,
  max,
  onDone,
  onClose,
}: {
  initial: Photo[];
  max: number;
  onDone: (photos: Photo[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lib = useMockupLibrary();
  const [photos, setPhotos] = useState<Photo[]>(initial);
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  // The scene picked while there is no screenshot yet: previewed with a
  // placeholder, and given to the first screenshot that is added.
  const [template, setTemplate] = useState<MockupSettings | null>(null);

  const current = photos[Math.min(index, photos.length - 1)] ?? null;
  const settings = current ? current.settings : template;
  const scene = lib.mockups.find((m) => m.recipe.id === settings?.scene) ?? null;
  const { shot: photoShot } = useShot(current?.url ?? null);
  const placeholder = useMemo(() => (!current && scene ? placeholderShot(scene.recipe) : null), [current, scene]);
  const shot = current ? photoShot : placeholder;
  const { layers, error: sceneError } = useLayers(scene);
  const view: MockupView | null = settings;

  function add(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    const room = max - photos.length;
    const ok = picked.filter((f) => !checkFile(f, "image", "Screenshot"));
    const bad = picked.find((f) => checkFile(f, "image", "Screenshot"));
    setNote(
      bad
        ? checkFile(bad, "image", `“${bad.name}”`)
        : ok.length > room
          ? `${max} screenshots fit a listing; the rest were left out.`
          : null,
    );
    const added = ok.slice(0, Math.max(0, room)).map(newPhoto);
    // The scene previewed beforehand goes to the first screenshot (the cover).
    if (photos.length === 0 && template && added[0]) added[0] = { ...added[0], settings: template };
    const next = [...photos, ...added];
    setPhotos(next);
    if (!current && next.length) setIndex(0);
    else if (ok.length) setIndex(photos.length);
  }

  const update = (i: number, patch: Partial<Photo>) => setPhotos((ps) => ps.map((p, k) => (k === i ? { ...p, ...patch } : p)));

  function move(from: number, to: number) {
    setPhotos((ps) => {
      const next = [...ps];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setIndex(to);
  }

  function remove(i: number) {
    setPhotos((ps) => ps.filter((_, k) => k !== i));
    setIndex((x) => Math.max(0, x > i ? x - 1 : Math.min(x, photos.length - 2)));
  }

  function pickScene(m: LoadedMockup | null) {
    const next = m ? { scene: m.recipe.id, ...defaultsFor(m, settings ?? undefined) } : null;
    if (current) update(index, { settings: next });
    else setTemplate(next);
  }
  function patch(p: Partial<MockupView>) {
    if (!settings) return;
    if (current) update(index, { settings: { ...settings, ...p } });
    else setTemplate({ ...settings, ...p });
  }

  async function finish() {
    if (busy) return;
    const todo = photos.filter((p) => p.settings && !(p.mockup && same(p.mockup.settings, p.settings))).length;
    try {
      let done = 0;
      const out: Photo[] = [];
      for (const [i, p] of photos.entries()) {
        if (!p.settings) {
          out.push({ ...p, mockup: null });
          continue;
        }
        if (p.mockup && same(p.mockup.settings, p.settings)) {
          out.push(p);
          continue;
        }
        done += 1;
        setBusy(`Making mockup ${done} of ${todo}…`);
        const m = lib.mockups.find((x) => x.recipe.id === p.settings!.scene);
        if (!m) throw new Error(`Screenshot ${i + 1}: its scene is not in the mockup folder.`);
        const label = i === 0 ? "cover" : `screenshot-${i + 1}`;
        const file = await renderMockupFile(await m.load(), await loadShot(p.url), p.settings, `${label}-mockup.png`);
        out.push({ ...p, mockup: { file, settings: p.settings, preview: URL.createObjectURL(file) } });
      }
      onDone(out);
      dialog.current?.close();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  }

  const strip = (
    <div className="mb-5 grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="admin-eyebrow">
          Screenshots · {photos.length}/{max} · the first is the cover
        </p>
        {note && (
          <p role="alert" className="text-xs font-medium">
            {note}
          </p>
        )}
      </div>
      <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {photos.map((p, i) => (
          <li key={p.key} className="w-40 shrink-0">
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-pressed={i === index}
              aria-label={`Screenshot ${i + 1}${i === 0 ? " (cover)" : ""}`}
              className={`relative block aspect-video w-full overflow-hidden rounded-xl border-2 ${
                i === index ? "border-[var(--foreground)]" : "border-transparent"
              }`}
            >
              <img src={p.mockup && same(p.mockup.settings, p.settings) ? p.mockup.preview : p.url} alt="" className="absolute inset-0 size-full object-cover object-top" />
              <span className="absolute top-1 left-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] text-white">
                {i === 0 ? "Cover" : i + 1}
              </span>
              {p.settings && <span className="absolute top-1 right-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] text-white">Mockup</span>}
            </button>
            <div className="mt-1 flex items-center justify-between text-xs">
              <span className="flex gap-2">
                <button type="button" className="admin-text-link min-h-0" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move screenshot ${i + 1} earlier`}>
                  ←
                </button>
                <button
                  type="button"
                  className="admin-text-link min-h-0"
                  disabled={i === photos.length - 1}
                  onClick={() => move(i, i + 1)}
                  aria-label={`Move screenshot ${i + 1} later`}
                >
                  →
                </button>
              </span>
              <button type="button" className="admin-text-link min-h-0" onClick={() => remove(i)} aria-label={`Remove screenshot ${i + 1}`}>
                Remove
              </button>
            </div>
          </li>
        ))}
        {photos.length < max && (
          <li className="w-40 shrink-0">
            <label
              className="media-drop"
              data-dragging={dragging || undefined}
              style={{ aspectRatio: "16 / 9" }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                add(e.dataTransfer.files);
              }}
            >
              <span className="px-2 text-center text-xs">
                Drop screenshots or <u>browse</u>
              </span>
              <input
                ref={input}
                type="file"
                multiple
                accept={IMAGE_TYPES}
                className="sr-only"
                onChange={(e) => {
                  add(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          </li>
        )}
      </ul>
    </div>
  );

  const message =
    lib.folder !== "ready"
      ? "Connect the mockup folder (right) to see the scenes."
      : !current && !settings
        ? "Pick a scene (right) to preview it, or add screenshots (above)."
        : !shot
          ? "Loading the screenshot…"
          : "Loading the scene…";

  return (
    <StudioDialog
      label="New listing · Photos"
      heading="Add photos"
      onClose={onClose}
      dialogRef={dialog}
      above={strip}
      preview={
        <>
          <MockupPreview layers={layers} shot={shot} view={view} originalUrl={current && !settings ? current.url : null} message={message} />
          <p className="text-xs opacity-60">
            {current
              ? settings
                ? "This screenshot goes in as a mockup (2560 × 1440, the site's 16:9 card). Its original is kept, so you can change it later."
                : "This screenshot goes in as it is. Pick a scene on the right to make it a mockup."
              : settings
                ? "Preview with a placeholder. Add a screenshot (above) and the first one lands in this scene."
                : "Every scene is on the right, each with the screenshot size that fits it best. Up to five screenshots."}
          </p>
          {sceneError && (
            <p role="alert" className="text-xs font-medium">
              {sceneError}
            </p>
          )}
        </>
      }
      controls={
        <>
          <SceneControls lib={lib} sceneId={settings?.scene ?? null} onScene={pickScene} view={view} onView={patch} allowOriginal />
          <div className="grid gap-2">
            <button type="button" className="admin-button" disabled={busy !== null || photos.length === 0} onClick={finish}>
              {busy ?? (photos.length === 0 ? "Add a screenshot first" : photos.length === 1 ? "Use this image" : `Use these ${photos.length} images`)}
            </button>
            <p className="text-xs opacity-60">Nothing uploads until you press &ldquo;Create listing&rdquo;.</p>
          </div>
        </>
      }
    />
  );
}
