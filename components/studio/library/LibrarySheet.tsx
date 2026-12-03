"use client";

import "@/app/studio/screens/library.css";
import { useState, type ReactNode } from "react";
import { Sheet, SheetError } from "../ui";
import { LibraryFilter, LibraryGrid, useLibrary, type LibraryFilterValue, type LibraryItem } from "./LibraryGrid";

export type LibrarySheetProps = {
  open: boolean;
  /** The sheet's title ("Add from library"). */
  title: string;
  /** A line under the title (the post's name). */
  subtitle?: ReactNode;
  onClose: () => void;
  /** How many may still be added (0: nothing can be picked). With 1, a tap on another tile swaps the pick. */
  max: number;
  /** URLs already in the post: shown as added, not pickable. */
  alreadyIn?: ReadonlySet<string>;
  /** Why an item can't go in (a story's 9:16 rule), or null. */
  disabledReason?: (item: LibraryItem) => string | null;
  /** Which kinds to offer; one kind hides the filter. Default both. */
  kinds?: readonly ("image" | "video")[];
  /** The picked items, in the order they were picked. The sheet waits (Add spins), shows a failure inside, and closes itself (onClose) once it resolves. */
  onAdd: (items: LibraryItem[]) => Promise<void> | void;
};

/**
 * Pick from the library (media.library) instead of uploading again: the
 * All / Pictures / Videos filter, the grid in select mode and a footer with
 * Cancel and "Add N". Each opening starts with nothing picked. At most `max`
 * picks: once full, the other tiles can't be picked and a line says so.
 */
export function LibrarySheet({ open, title, subtitle, onClose, max, alreadyIn, disabledReason, kinds, onAdd }: LibrarySheetProps) {
  const only = kinds && kinds.length === 1 ? kinds[0] : null;
  const [filter, setFilter] = useState<LibraryFilterValue>("all");
  const [chosen, setChosen] = useState<LibraryItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Each opening starts fresh (the footer lives outside the sheet's content, so the state lives here).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setFilter("all");
      setChosen([]);
      setError(null);
    }
  }

  const shown: LibraryFilterValue = only ?? filter;
  const lib = useLibrary(shown, open);

  const room = Math.max(0, Math.floor(max));
  const swap = room === 1;
  const full = !swap && chosen.length >= room;
  const selected = new Set<string>(chosen.map((c) => c.id));

  function toggle(item: LibraryItem) {
    if (busy) return;
    setError(null);
    setChosen((c) => (c.some((x) => x.id === item.id) ? c.filter((x) => x.id !== item.id) : swap ? [item] : c.length < room ? [...c, item] : c));
  }

  // At most `room`, should the room shrink while the sheet is open.
  const picks = chosen.slice(0, room);
  const n = picks.length;

  async function add() {
    if (busy || n === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(picks);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const roomText =
    room === 0
      ? "Nothing more fits."
      : swap
        ? n
          ? "1 picked. Tap another to change it."
          : "Pick one."
        : n === 0
          ? `Pick up to ${room}.`
          : n < room
            ? `${n} picked, up to ${room - n} more.`
            : `${n} picked. That's all that fits.`;

  const footer = (
    <>
      <button type="button" className="st-btn st-btn-ghost" onClick={onClose} disabled={busy}>
        Cancel
      </button>
      <button type="button" className="st-btn" onClick={add} disabled={busy || n === 0} data-busy={busy}>
        {n ? `Add ${n}` : "Add"}
      </button>
    </>
  );

  return (
    <Sheet open={open} onClose={onClose} title={title} subtitle={subtitle} size="large" wide footer={footer}>
      <div className="st-lib-sheet">
        {!only && <LibraryFilter value={filter} onChange={setFilter} label="Show" block />}
        <p className="st-note st-lib-room" aria-live="polite">
          {roomText}
        </p>
        <SheetError error={error} />
        <LibraryGrid
          items={lib.items}
          more={lib.more}
          loadingMore={lib.loadingMore}
          onMore={lib.onMore}
          capped={lib.capped}
          mode="select"
          label={only === "video" ? "Your videos, newest first" : only === "image" ? "Your pictures, newest first" : "Your uploads, newest first"}
          filter={shown}
          selected={selected}
          onToggle={toggle}
          disabledReason={disabledReason}
          added={alreadyIn}
          fullReason={full ? (room === 0 ? "Nothing more fits." : "That's all that fits. Tap a picked one to remove it.") : null}
        />
      </div>
    </Sheet>
  );
}
