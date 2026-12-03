"use client";

import { useId, useRef, useState } from "react";

type Hsv = { h: number; s: number; v: number };

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const isHex = (v: string | undefined | null): v is string => /^#[0-9a-f]{6}$/i.test(v ?? "");

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return "#" + [f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, "0")).join("");
}

/** Follows the pointer over `el` from press to release, as 0..1 across and down. */
function track(el: HTMLElement, e: React.PointerEvent, apply: (x: number, y: number) => void) {
  el.setPointerCapture(e.pointerId);
  const box = el.getBoundingClientRect();
  const at = (ev: { clientX: number; clientY: number }) =>
    apply(clamp((ev.clientX - box.left) / box.width), clamp((ev.clientY - box.top) / box.height));
  at(e);
  const move = (ev: PointerEvent) => at(ev);
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

type EyeDropperWindow = { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } };

const BRAND = [
  { hex: "#f4f1ea", name: "Off-white" },
  { hex: "#0a0a0a", name: "Black" },
  { hex: "#ff4d00", name: "Orange" },
  { hex: "#c8c9cc", name: "Grey" },
  { hex: "#ffffff", name: "White" },
];

/**
 * A colour as one row (its name, the hex and a swatch) that opens a floating
 * picker: colour square, hue bar, hex field, pick-from-screen (Chrome /
 * Edge) and quick swatches. `value` undefined means the scene's own colour
 * (`fallback`). The mk-* classes are the Studio's styling hooks (see
 * SceneControls in ./parts.tsx).
 */
export function ColorField({
  label,
  value,
  fallback,
  onChange,
  swatches: presets = BRAND,
}: {
  /** What is coloured ("Background", "Screen edge"); "colour" is added where it is read out. */
  label: string;
  value: string | undefined;
  fallback: string;
  onChange: (hex: string | undefined) => void;
  /** Quick picks under the picker; the brand's colours when left out. */
  swatches?: { hex: string; name: string }[];
}) {
  const uid = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const current = (isHex(value) ? value : fallback).toLowerCase();
  const [open, setOpen] = useState(false);
  // The picker's own position: hue survives a trip through grey or black.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(current));
  if (hsvToHex(hsv) !== current) setHsv(hexToHsv(current));
  const [typed, setTyped] = useState<string | null>(null);

  const set = (next: Hsv) => {
    setHsv(next);
    setTyped(null);
    onChange(hsvToHex(next));
  };
  const setHex = (hex: string) => {
    setTyped(null);
    onChange(hex.toLowerCase());
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  // Escape closes the picker only, not a sheet it sits in. It listens on the whole row, so it also
  // works while focus is still on the trigger (where it stays when the picker opens).
  const onEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const canPick = typeof window !== "undefined" && !!(window as unknown as EyeDropperWindow).EyeDropper;

  async function pickFromScreen() {
    const Dropper = (window as unknown as EyeDropperWindow).EyeDropper;
    if (!Dropper) return;
    try {
      const { sRGBHex } = await new Dropper().open();
      if (isHex(sRGBHex)) setHex(sRGBHex);
    } catch {
      // closed with Esc
    }
  }

  const name = `${label} colour`;
  const hueColour = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const swatches = [{ hex: fallback.toLowerCase(), name: "Scene's own" }, ...presets.filter((b) => b.hex !== fallback.toLowerCase())];

  return (
    <div className="mk-color relative grid gap-2" onKeyDown={open ? onEscape : undefined}>
      <div className="mk-color-row flex items-center gap-3">
        <button
          ref={trigger}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={open ? `${uid}-picker` : undefined}
          aria-label={`${name}: ${current}. ${open ? "Close" : "Open"} the colour picker`}
          className="mk-color-btn flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className="mk-color-label admin-eyebrow min-w-0 flex-1 truncate">{label}</span>
          <span className="mk-color-hex font-mono text-xs uppercase">{current}</span>
          <span className="mk-swatch size-7 shrink-0 rounded-full border border-[var(--line)]" style={{ background: current }} />
        </button>
        {value !== undefined && (
          <button type="button" className="mk-quiet mk-reset admin-text-link min-h-0" onClick={() => onChange(undefined)} aria-label={`Reset ${name.toLowerCase()} to the scene's own`}>
            Reset
          </button>
        )}
      </div>

      {open && (
        <div
          id={`${uid}-picker`}
          role="dialog"
          aria-label={name}
          className="mk-pop absolute top-full right-0 left-0 z-20 mt-2 grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--background)] p-3 shadow-[0_24px_60px_rgb(0_0_0/0.28)]"
        >
          <div className="mk-pop-head flex items-center justify-between">
            <p className="mk-pop-title text-xs font-medium">{name}</p>
            <button type="button" className="mk-pop-close admin-text-link min-h-0" onClick={close} aria-label="Close the colour picker">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="m2 2 8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Saturation across, brightness down. */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Saturation and brightness"
            aria-valuetext={current}
            aria-valuenow={Math.round(hsv.s * 100)}
            className="mk-sv relative h-36 cursor-crosshair touch-none rounded-lg"
            style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueColour})` }}
            onPointerDown={(e) => track(e.currentTarget, e, (x, y) => set({ h: hsv.h, s: x, v: 1 - y }))}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.1 : 0.02;
              if (e.key === "ArrowLeft") set({ ...hsv, s: clamp(hsv.s - step) });
              else if (e.key === "ArrowRight") set({ ...hsv, s: clamp(hsv.s + step) });
              else if (e.key === "ArrowUp") set({ ...hsv, v: clamp(hsv.v + step) });
              else if (e.key === "ArrowDown") set({ ...hsv, v: clamp(hsv.v - step) });
              else return;
              e.preventDefault();
            }}
          >
            <span
              aria-hidden="true"
              className="mk-knob pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
              style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: current }}
            />
          </div>

          <div
            role="slider"
            tabIndex={0}
            aria-label="Hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            className="mk-hue relative h-3.5 cursor-pointer touch-none rounded-full"
            style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
            onPointerDown={(e) => track(e.currentTarget, e, (x) => set({ ...hsv, h: Math.min(359.9, x * 360) }))}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 20 : 4;
              if (e.key === "ArrowLeft") set({ ...hsv, h: (hsv.h - step + 360) % 360 });
              else if (e.key === "ArrowRight") set({ ...hsv, h: (hsv.h + step) % 360 });
              else return;
              e.preventDefault();
            }}
          >
            <span
              aria-hidden="true"
              className="mk-knob pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
              style={{ left: `${(hsv.h / 360) * 100}%`, background: hueColour }}
            />
          </div>

          <div className="mk-hex-row flex items-center gap-2">
            <label className="sr-only" htmlFor={`${uid}-hex`}>
              Hex colour
            </label>
            <input
              id={`${uid}-hex`}
              className="mk-hex admin-input min-h-0 flex-1 px-2.5 py-1.5 font-mono text-xs uppercase"
              value={typed ?? current}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              maxLength={7}
              onChange={(e) => {
                const v = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
                setTyped(v);
                if (isHex(v)) onChange(v.toLowerCase());
              }}
              onBlur={() => setTyped(null)}
            />
            {canPick && (
              <button type="button" className="mk-pick admin-status min-h-0 shrink-0" onClick={pickFromScreen} title="Pick a colour from anywhere on the screen">
                Pick from screen
              </button>
            )}
          </div>

          <div className="mk-sws flex flex-wrap gap-2">
            {swatches.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                onClick={() => (sw.hex === fallback.toLowerCase() ? onChange(undefined) : setHex(sw.hex))}
                aria-label={sw.name}
                title={`${sw.name} ${sw.hex}`}
                aria-pressed={current === sw.hex}
                className={`mk-sw size-7 rounded-full border ${current === sw.hex ? "border-[var(--foreground)]" : "border-[var(--line)]"}`}
                style={{ background: sw.hex }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
