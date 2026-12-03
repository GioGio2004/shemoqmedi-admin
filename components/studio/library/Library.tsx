"use client";

import "@/app/studio/screens/library.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { showAlert, showError } from "@/components/admin/Alerts";
import { downloadMedia } from "@/lib/studio/download";
import { useStudioTitle } from "../chrome";
import { CloseIcon, DownloadIcon } from "../icons";
import { Lightbox, type LightboxItem } from "../Lightbox";
import { MEDIA_MAX } from "../queue/mediaEdit";
import { LibraryFilter, LibraryGrid, libraryKindWord, libraryWhenSpoken, useLibrary, type LibraryFilterValue, type LibraryItem } from "./LibraryGrid";

// The Library page (/library): every picture and video uploaded or made in
// the Studio (media.library), to look at, download or start a new post from
// instead of uploading them again. A tap opens the picture view; Select picks
// several for a new post (/create?add=<id>,<id>…) or a download, each of the
// first MEDIA_MAX (a download fetches every file at once, so it is kept to a
// post's worth).

/** The picture view gets the tapped item and up to this many on each side (it loads every slide at once). */
const VIEW_SPAN = 5;

const GRID_LABEL: Record<LibraryFilterValue, string> = {
  all: "Your uploads, newest first",
  image: "Your pictures, newest first",
  video: "Your videos, newest first",
};

type Viewer = { items: LibraryItem[]; start: number; el: HTMLElement; now: number };

export function Library() {
  useStudioTitle("Library");
  const router = useRouter();
  const [filter, setFilter] = useState<LibraryFilterValue>("all");
  const lib = useLibrary(filter);
  const [selecting, setSelecting] = useState(false);
  // In the order they were picked; kept across filters (pictures under Pictures, then a video under Videos).
  const [picked, setPicked] = useState<LibraryItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const selectBtn = useRef<HTMLButtonElement>(null);
  const shownRef = useRef<readonly LibraryItem[] | undefined>(undefined);
  useEffect(() => {
    shownRef.current = lib.items;
  });


  const n = picked.length;
  const selected = useMemo(() => new Set<string>(picked.map((p) => p.id)), [picked]);

  function stopSelecting() {
    setSelecting(false);
    setPicked([]);
    selectBtn.current?.focus({ preventScroll: true });
  }

  // Escape leaves Select (unless a sheet or the picture view has it).
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      setSelecting(false);
      setPicked([]);
      selectBtn.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);

  function toggle(item: LibraryItem) {
    setPicked((p) => (p.some((x) => x.id === item.id) ? p.filter((x) => x.id !== item.id) : [...p, item]));
  }

  function open(item: LibraryItem, el: HTMLElement) {
    const list = lib.items ?? [];
    const i = list.findIndex((x) => x.id === item.id);
    if (i < 0) {
      setViewer({ items: [item], start: 0, el, now: Date.now() });
      return;
    }
    const from = Math.max(0, i - VIEW_SPAN);
    setViewer({ items: list.slice(from, i + VIEW_SPAN + 1), start: i - from, el, now: Date.now() });
  }

  // The tile of picture i in the view (to fly back into), wherever it now sits in the grid.
  function tileFor(id: string | undefined) {
    const at = id ? (shownRef.current?.findIndex((x) => x.id === id) ?? -1) : -1;
    if (at < 0) return null;
    return grid.current?.querySelectorAll<HTMLElement>(".st-lib-media")[at] ?? null;
  }

  const viewItems = useMemo<LightboxItem[]>(() => {
    if (!viewer) return [];
    const { items, now } = viewer;
    return items.map((it) => ({
      url: it.url,
      w: it.width ?? undefined,
      h: it.height ?? undefined,
      kind: it.kind,
      alt: `${libraryKindWord(it)}, ${libraryWhenSpoken(it.createdAt, now)}`,
    }));
  }, [viewer]);

  function newPost() {
    if (!n) return;
    const ids = picked.slice(0, MEDIA_MAX).map((p) => p.id);
    router.push(`/create?add=${ids.join(",")}`);
  }

  async function download() {
    if (saving || !n) return;
    // A post's worth at most: every file is fetched into memory at once.
    const items = picked.slice(0, MEDIA_MAX).map((p) => ({ url: p.url, kind: p.kind }));
    setSaving(true);
    try {
      const how = await downloadMedia(items, "shemoqmedi-library");
      if (how === "saved") showAlert("Downloaded.", "success");
      if (how === "opened") showAlert(items.length > 1 ? "Opened in new tabs: save them from there." : "Opened in a new tab: save it from there.", "success");
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  }

  const empty = lib.items !== undefined && lib.items.length === 0;

  return (
    <div className="st-lib-page" data-selecting={selecting || undefined}>
      <header className="st-head st-in">
        <p className="st-eyebrow">
          <span>Studio</span>
        </p>
        <div className="st-head-row">
          <h1 className="st-h1" data-large-title="">
            Library.
          </h1>
        </div>
        <p className="st-lede">Every picture and video you&apos;ve uploaded or made. Reuse them instead of uploading again.</p>
      </header>

      {/* The filter and Select stay under the top bar, so Select is in reach however far down the grid goes. */}
      <div className="st-lib-page-tools">
        <LibraryFilter value={filter} onChange={setFilter} label="Show" />
        <button
          ref={selectBtn}
          type="button"
          className="st-chip st-chip-sm"
          aria-pressed={selecting}
          disabled={!selecting && (lib.items === undefined || empty)}
          onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
        >
          Select
        </button>
      </div>

      {/* The selection bar is fixed at the foot of the screen, but comes before the grid, so focus reaches its actions before up to 200 tiles. */}
      {selecting && (
        <div className="st-lib-page-sel" role="group" aria-label="Selection">
          <button type="button" className="st-btn st-btn-quiet st-btn-sm st-lib-page-btn" onClick={stopSelecting} title="Cancel">
            <CloseIcon size={18} />
            <span className="st-lib-page-btn-tx">Cancel</span>
          </button>
          <p className="st-lib-page-sel-count" aria-live="polite">
            <b>{n ? `${n} selected` : "Select items"}</b>
            {n > MEDIA_MAX && <small>Only the first {MEDIA_MAX} are used.</small>}
          </p>
          <button type="button" className="st-btn st-btn-ghost st-btn-sm st-lib-page-btn" onClick={download} disabled={!n || saving} data-busy={saving} title="Download">
            <DownloadIcon size={18} />
            <span className="st-lib-page-btn-tx">Download</span>
          </button>
          <button type="button" className="st-btn st-btn-sm" onClick={newPost} disabled={!n}>
            New post
          </button>
        </div>
      )}

      <div ref={grid}>
        <LibraryGrid
          items={lib.items}
          more={lib.more}
          loadingMore={lib.loadingMore}
          onMore={lib.onMore}
          capped={lib.capped}
          mode={selecting ? "select" : "browse"}
          label={GRID_LABEL[filter]}
          filter={filter}
          selected={selected}
          onToggle={toggle}
          onOpen={open}
        />
      </div>

      {viewer && (
        <Lightbox
          items={viewItems}
          start={viewer.start}
          origin={viewer.el}
          originFor={(i) => tileFor(viewer.items[i]?.id)}
          label="Library"
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
