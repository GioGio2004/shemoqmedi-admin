"use client";

import "@/app/studio/screens/library.css";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { relativeTime, toTbilisiInput } from "@/lib/studio/time";
import { useNow } from "../hooks";
import { CheckIcon, LibraryIcon } from "../icons";
import { ikUrl } from "../media";
import { Segmented, Skel } from "../ui";

// The library: every picture and video uploaded or made in the Studio
// (media.library), to use again instead of uploading it again. LibraryGrid
// draws it as clean tiles (nothing over a picture but the pick), LibraryFilter
// switches All / Pictures / Videos, useLibrary runs the query a page at a time.
// LibrarySheet puts the three in a sheet to pick from.

export type LibraryResult = FunctionReturnType<typeof api.media.library>;
/** One library item: media entry, video length (or null) and scene recipe (or null). */
export type LibraryItem = LibraryResult["items"][number];
export type LibraryFilterValue = "all" | "image" | "video";

/** How many items a page adds ("Show more"), and the most the query returns (convex/lib/mediaEntry.ts LIBRARY_LIMIT_*). */
export const LIBRARY_PAGE = 60;
export const LIBRARY_MAX = 200;

/**
 * media.library, a page at a time, for `filter`. Skipped while `enabled` is
 * false; each time it is enabled again, and on a new filter, it starts at
 * one page. While "Show more" loads, the items already shown stay (no
 * skeleton) and `loadingMore` is true. `items` is undefined while the first
 * page loads. `capped` is true when more exist past the LIBRARY_MAX shown
 * (the grid says so instead of "Show more"). Spread the result into
 * LibraryGrid.
 * TODO: page media.library with Convex `paginate` over an index of Studio
 * files (usePaginatedQuery), so "Show more" goes past 200 and past the
 * server's RECENT_SCAN window (convex/media.ts).
 */
export function useLibrary(filter: LibraryFilterValue, enabled = true) {
  const [limit, setLimit] = useState(LIBRARY_PAGE);
  const [last, setLast] = useState<{ filter: LibraryFilterValue; result: LibraryResult } | null>(null);
  const [was, setWas] = useState({ enabled, filter });
  if (was.enabled !== enabled || was.filter !== filter) {
    setWas({ enabled, filter });
    setLimit(LIBRARY_PAGE);
    if (enabled && !was.enabled) setLast(null);
  }
  const result = useQuery(api.media.library, enabled ? { ...(filter === "all" ? {} : { kind: filter }), limit } : "skip");
  if (result !== undefined && (!last || last.result !== result || last.filter !== filter)) setLast({ filter, result });
  const stale = result === undefined && enabled && last?.filter === filter ? last.result : undefined;
  const shown = enabled ? (result ?? stale) : undefined;
  return {
    items: shown?.items,
    more: !!shown?.more && limit < LIBRARY_MAX,
    capped: !!shown?.more && limit >= LIBRARY_MAX,
    loadingMore: stale !== undefined,
    onMore: () => setLimit((l) => Math.min(l + LIBRARY_PAGE, LIBRARY_MAX)),
  };
}

/** All / Pictures / Videos: a small segmented control. */
export function LibraryFilter({ value, onChange, label = "Show", block = false, className }: { value: LibraryFilterValue; onChange: (value: LibraryFilterValue) => void; label?: string; block?: boolean; className?: string }) {
  return (
    <Segmented
      kind="radio"
      size="sm"
      block={block}
      label={label}
      className={className}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: "All" },
        { value: "image", label: "Pictures" },
        { value: "video", label: "Videos" },
      ]}
    />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// What a tile says (under the picture, and to VoiceOver)
// ─────────────────────────────────────────────────────────────────────────────

/** 24 → "0:24", 65 → "1:05". */
export function clockDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function spokenDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  return m ? (r ? `${part(m, "minute")} ${part(r, "second")}` : part(m, "minute")) : part(r, "second");
}

/** "Picture", "Scene picture", "Video", "Scene video". */
export function libraryKindWord(item: Pick<LibraryItem, "kind" | "mockup">) {
  const base = item.kind === "video" ? "video" : "picture";
  return item.mockup ? `Scene ${base}` : base === "video" ? "Video" : "Picture";
}

/** The line under a tile: "Video · 0:24", "Scene picture". */
export function libraryKindText(item: Pick<LibraryItem, "kind" | "mockup" | "durationSec">) {
  const word = libraryKindWord(item);
  return item.kind === "video" && item.durationSec ? `${word} · ${clockDuration(item.durationSec)}` : word;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** "20 Nov" (with the year when it isn't this one), Tbilisi time, in the given month names. */
function libraryDate(ms: number, now: number, months: readonly string[]) {
  const [y, m, d] = toTbilisiInput(ms).slice(0, 10).split("-").map(Number);
  const year = String(y) !== toTbilisiInput(now).slice(0, 4) ? ` ${y}` : "";
  return `${d} ${months[m - 1]}${year}`;
}

/** When it was added: "Just now", "3 h ago", "2 days ago" within a week, then "20 Nov" (with the year when it isn't this one), Tbilisi time. */
export function libraryWhen(ms: number, now: number) {
  if (now - ms < WEEK_MS) {
    const rel = relativeTime(Math.min(ms, now), now);
    return rel === "now" ? "Just now" : rel;
  }
  return libraryDate(ms, now, MONTHS);
}

/** libraryWhen as VoiceOver should read it: "just now", "3 hours ago", "5 minutes ago", "2 days ago", then "20 November". */
export function libraryWhenSpoken(ms: number, now: number) {
  const ago = now - Math.min(ms, now);
  if (ago >= WEEK_MS) return libraryDate(ms, now, MONTHS_LONG);
  if (ago < MINUTE_MS) return "just now";
  // The same rounding as relativeTime, so it says what the tile shows.
  const [count, unit] = ago < HOUR_MS ? [Math.round(ago / MINUTE_MS), "minute"] : ago < DAY_MS ? [Math.round(ago / HOUR_MS), "hour"] : [Math.round(ago / DAY_MS), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** What VoiceOver reads for a tile: "Scene video, 24 seconds, 2 days ago" (`when` from libraryWhenSpoken). */
function spokenLabel(item: LibraryItem, when: string) {
  return [libraryKindWord(item), item.kind === "video" && item.durationSec ? spokenDuration(item.durationSec) : null, when].filter(Boolean).join(", ");
}

// ─────────────────────────────────────────────────────────────────────────────
// The grid
// ─────────────────────────────────────────────────────────────────────────────

export type LibraryGridProps = {
  /** The items, newest first (useLibrary); undefined while loading (skeleton tiles). */
  items: readonly LibraryItem[] | undefined;
  /** "select": tiles toggle (aria-pressed); "browse": a tap opens the item (onOpen). */
  mode: "select" | "browse";
  /** The list's accessible name ("Your uploads, newest first"). */
  label: string;
  /** Select mode: the picked ids (a ring and a check). */
  selected?: ReadonlySet<string>;
  /** Select mode: a tap on a tile that can be picked or unpicked. */
  onToggle?: (item: LibraryItem) => void;
  /** Browse mode: a tap on a tile, with its picture box (the Lightbox's `origin`). */
  onOpen?: (item: LibraryItem, el: HTMLElement) => void;
  /** Why an item can't be picked, or null: the tile dims, the reason shows under it, as its tooltip and its description. */
  disabledReason?: (item: LibraryItem) => string | null;
  /** URLs already in the post: dimmed, "Already added" under them, not pickable (no mark over the picture). */
  added?: ReadonlySet<string>;
  /** Set when nothing more can be picked: tiles not picked dim and can't be picked; the reason is their tooltip and description (not drawn on each). */
  fullReason?: string | null;
  /** The filter in effect, for the empty state's words. */
  filter?: LibraryFilterValue;
  /** More items past these: a "Show more" button that calls onMore. */
  more?: boolean;
  onMore?: () => void;
  /** "Show more" is loading (the button spins; focus then moves to the first new tile). */
  loadingMore?: boolean;
  /** More exist past the most the grid shows: a quiet line says only the newest are shown. */
  capped?: boolean;
};

const EMPTY: Record<LibraryFilterValue, { title: string; line: string }> = {
  all: { title: "Nothing uploaded yet.", line: "Photos and videos you upload or make in Create show up here." },
  image: { title: "No pictures yet.", line: "Photos you upload or make in Create show up here." },
  video: { title: "No videos yet.", line: "Videos you upload or make in Create show up here." },
};

/**
 * The library as a grid of tiles: three across on phones, more on wider
 * screens. Each tile is a button: the picture (an ImageKit thumbnail, or the
 * video's first frame) clean on its rounded corners, and under it what it is
 * ("Video · 0:24", "Scene picture") and when. In select mode a picked tile
 * has a ring and a small check, the one mark over a picture. Loading shows
 * skeleton tiles, an empty library says so, and "Show more" asks for the
 * next page (then focus moves to the first new tile).
 */
export function LibraryGrid({ items, mode, label, selected, onToggle, onOpen, disabledReason, added, fullReason = null, filter = "all", more = false, onMore, loadingMore = false, capped = false }: LibraryGridProps) {
  const uid = useId();
  const now = useNow(60_000);
  const list = useRef<HTMLUListElement>(null);
  // "Show more" was pressed with this many tiles: once the next page is in, focus goes to the first new one.
  const focusFrom = useRef<number | null>(null);
  useEffect(() => {
    const from = focusFrom.current;
    if (from === null || loadingMore) return;
    focusFrom.current = null;
    if (!items || items.length <= from) return;
    list.current?.querySelectorAll<HTMLElement>(".st-lib-tile")[from]?.focus();
  }, [items, loadingMore]);

  function showMore() {
    if (loadingMore || !onMore || !items) return;
    focusFrom.current = items.length;
    onMore();
  }

  if (items === undefined) {
    return (
      <div className="st-lib" aria-busy="true">
        <ul className="st-lib-grid" aria-label={`${label}, loading`}>
          {Array.from({ length: 12 }, (_, i) => (
            <li key={i} className="st-lib-skel-tile" aria-hidden="true">
              <Skel className="st-lib-skel" />
              <Skel className="st-lib-skel-line" />
              <Skel className="st-lib-skel-line is-short" />
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (items.length === 0) {
    const empty = EMPTY[filter];
    return (
      <div className="st-lib">
        <div className="st-lib-empty">
          <LibraryIcon size={30} />
          <p className="st-lib-empty-title">{empty.title}</p>
          <p className="st-lib-empty-line">{empty.line}</p>
        </div>
      </div>
    );
  }

  const fullId = `${uid}-full`;
  return (
    <div className="st-lib">
      <ul ref={list} className="st-lib-grid" aria-label={label}>
        {items.map((item) => {
          const on = mode === "select" && (selected?.has(item.id) ?? false);
          const isAdded = !on && (added?.has(item.url) ?? false);
          const why = isAdded ? "Already added" : (disabledReason?.(item) ?? null);
          const blocked = mode === "select" && !on && !why && !!fullReason;
          return (
            <Tile
              key={item.id}
              item={item}
              mode={mode}
              on={on}
              added={isAdded}
              why={why}
              blocked={blocked && fullReason ? { id: fullId, text: fullReason } : null}
              whyId={`${uid}-why-${item.id}`}
              when={libraryWhen(item.createdAt, now)}
              whenSpoken={libraryWhenSpoken(item.createdAt, now)}
              onToggle={onToggle}
              onOpen={onOpen}
            />
          );
        })}
      </ul>
      {fullReason && (
        <p id={fullId} hidden>
          {fullReason}
        </p>
      )}
      {(more || loadingMore) && onMore ? (
        // Not `disabled` while loading: the focused button would drop focus to the page.
        <button type="button" className="st-btn st-btn-ghost st-btn-sm st-lib-more" onClick={showMore} aria-disabled={loadingMore || undefined} data-busy={loadingMore}>
          Show more
        </button>
      ) : (
        capped && <p className="st-note st-lib-capped">Showing the newest {items.length}.</p>
      )}
    </div>
  );
}

function Tile({
  item,
  mode,
  on,
  added,
  why,
  blocked,
  whyId,
  when,
  whenSpoken,
  onToggle,
  onOpen,
}: {
  item: LibraryItem;
  mode: "select" | "browse";
  on: boolean;
  added: boolean;
  why: string | null;
  blocked: { id: string; text: string } | null;
  whyId: string;
  when: string;
  whenSpoken: string;
  onToggle?: (item: LibraryItem) => void;
  onOpen?: (item: LibraryItem, el: HTMLElement) => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const near = useNear(box, item.kind === "video");
  const off = !!why || !!blocked;
  const spoken = spokenLabel(item, whenSpoken);
  const click = () => {
    if (off) return;
    if (mode === "browse") {
      if (box.current) onOpen?.(item, box.current);
    } else onToggle?.(item);
  };
  return (
    <li className="st-lib-cell">
      <button
        type="button"
        className="st-lib-tile"
        aria-pressed={mode === "select" ? on : undefined}
        aria-disabled={off || undefined}
        aria-label={mode === "browse" ? `Open ${spoken.charAt(0).toLowerCase()}${spoken.slice(1)}` : spoken}
        aria-describedby={why ? whyId : (blocked?.id ?? undefined)}
        title={why ?? blocked?.text ?? undefined}
        data-added={added || undefined}
        onClick={click}
      >
        <span ref={box} className="st-lib-media" data-kind={item.kind}>
          {near && (item.kind === "video" ? <video src={`${item.url}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} /> : <Thumb url={item.url} />)}
          {on && (
            <span className="st-lib-check" aria-hidden="true">
              <CheckIcon size={14} />
            </span>
          )}
        </span>
        <span className="st-lib-cap">
          <span className="st-lib-kind">{libraryKindText(item)}</span>
          {why ? (
            <span id={whyId} className="st-lib-why">
              {why}
            </span>
          ) : (
            <span className="st-lib-date">{when}</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** A picture thumbnail about 360 px wide, fading in once loaded (at once when cached). */
function Thumb({ url }: { url: string }) {
  return (
    <img
      ref={(el) => {
        if (el && el.complete && el.naturalWidth) el.classList.add("is-loaded");
      }}
      className="st-fade-img"
      src={ikUrl(url, 360)}
      alt=""
      decoding="async"
      draggable={false}
      onLoad={(e) => e.currentTarget.classList.add("is-loaded")}
      onError={(e) => e.currentTarget.classList.add("is-loaded")}
    />
  );
}

/** The scroll box tiles sit in: a sheet's body (it clips them), or null for the page (the viewport). */
function scrollRoot(el: Element) {
  return el.closest(".st-sheet-in");
}

/**
 * Whether a tile's media should be mounted, watched against its scroll box
 * (scrollRoot). A picture: true once it comes within 600px, then stays true.
 * A video (`video`): true once within 100px and false again once more than a
 * screen away, so only about a screen of <video> elements is ever alive (each
 * holds range requests and a decoded frame; iOS Safari copes badly with
 * many). The tile's placeholder shows while it is not.
 * Later: a poster frame saved at upload, shown as an ImageKit <img>.
 */
function useNear(ref: RefObject<HTMLElement | null>, video = false) {
  const [near, setNear] = useState(false);
  // A picture is done watching once near; a video keeps watching both ways.
  const done = near && !video;
  useEffect(() => {
    const el = ref.current;
    if (!el || done) return;
    if (typeof IntersectionObserver === "undefined") {
      const t = window.setTimeout(() => setNear(true), 0);
      return () => window.clearTimeout(t);
    }
    const root = scrollRoot(el);
    if (!video) {
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setNear(true);
            io.disconnect();
          }
        },
        { root, rootMargin: "600px 0px" },
      );
      io.observe(el);
      return () => io.disconnect();
    }
    // Two-way for a video: mount when close, unmount when a screen away (the gap stops it flickering at one edge).
    const close = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setNear(true);
    }, { root, rootMargin: "100px 0px" });
    const screen = Math.round(root?.clientHeight || window.innerHeight);
    const far = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last && !last.isIntersecting) setNear(false);
    }, { root, rootMargin: `${screen}px 0px` });
    close.observe(el);
    far.observe(el);
    return () => {
      close.disconnect();
      far.disconnect();
    };
  }, [done, ref, video]);
  return near;
}
