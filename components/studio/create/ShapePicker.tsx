"use client";

import { useRef } from "react";
import { FEED_SHAPES, SHAPES, type MockupFormat } from "@/lib/studio/postImage";

/**
 * The feed post's shape, as cards: the shape drawn to scale, its name and
 * ratio, where it works best, and a tag on the shape a network does best with
 * (4:5 for the feed and LinkedIn, 9:16 for videos). A radio group: arrow keys
 * move between the shapes.
 */
export function ShapePicker({ value, onChange, label = "Shape of the scene pictures and videos" }: { value: MockupFormat; onChange: (next: MockupFormat) => void; label?: string }) {
  const group = useRef<HTMLDivElement>(null);
  const move = (e: React.KeyboardEvent) => {
    const i = FEED_SHAPES.indexOf(value);
    const n = FEED_SHAPES.length;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (next === null) return;
    e.preventDefault();
    onChange(FEED_SHAPES[next]);
    group.current?.querySelector<HTMLElement>(`[data-value="${FEED_SHAPES[next]}"]`)?.focus();
  };
  return (
    <div ref={group} className="st-shapes" role="radiogroup" aria-label={label} onKeyDown={move}>
      {FEED_SHAPES.map((s) => {
        const sh = SHAPES[s];
        const on = s === value;
        // The glyph: the shape to scale inside a 28 px box.
        const k = 28 / Math.max(sh.width, sh.height);
        return (
          <button key={s} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-value={s} className="st-shape" onClick={() => !on && onChange(s)}>
            <span className="st-shape-glyph" aria-hidden="true">
              <i style={{ width: Math.round(sh.width * k), height: Math.round(sh.height * k) }} />
            </span>
            <span className="st-shape-tx">
              <b>
                {sh.label} <span className="st-tnum">{sh.ratio}</span>
              </b>
              <small>{sh.where}</small>
            </span>
            {sh.best && <span className="st-shape-best">{sh.best}</span>}
          </button>
        );
      })}
    </div>
  );
}
