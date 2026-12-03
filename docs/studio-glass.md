# Studio design system: plain and solid

The Studio (studio.shemoqmedi.space, `app/studio/*`, `components/studio/*`) is
an iOS-style app on plain, solid surfaces, light first, dark too. (The file
and the `--st-glass*` token names keep the word "glass" from the first design;
nothing is see-through any more.) This is the contract the
screens build on. The source of truth for the look is the "Variant A — Light
liquid" mockup; the foundation below implements it with three mandatory
changes from Giorgi:

1. **Plain and solid, no bezel.** The page is one plain colour: the paper
   `#f4f1ea` in light, a warm graphite `#171614` in dark. A surface is one
   opaque fill on it (a lighter paper in light, a lighter graphite in dark), a
   crisp 0.5px hairline (`--st-ring`), the 1px top line (`--st-spec`) and a soft
   shadow. **Nothing see-through, no blur, no artwork behind, no gradients**
   (Giorgi, 2026-12-03): no `backdrop-filter`, no translucent fills, no sheen,
   gloss, grain or spotlight. Only three things keep an alpha: hairlines and
   shadows, the press and hover tint, and the dim behind an open sheet. No
   white rim, no padded glass
   frame around cards, pictures, buttons or the tab bar, no tab-bar "lens".
   Pictures in cards sit **flush**, their corners rounded with the card.
2. **The crow is the logo.** `.st-crow` draws `public/icons/crow-mark.png`
   (transparent silhouette) as a CSS mask filled with `currentColor`: black in
   light mode, white in dark. Never the old "S" tile.
3. **No blue.** The accent is black in light mode, white in dark
   (`--st-accent`, the glossy primary, focus rings). Colour comes only from
   the posts' own artwork. Failed = muted red text or dot (`--st-danger`) only.
   The old `.st-btn-blue` / `data-tone="blue"` names are removed.

Copy is English, short and plain; no emoji in chrome.

## Files

| File | What |
| --- | --- |
| `app/studio/studio.css` | Tokens, surfaces, every shared class. Loaded by `app/studio/layout.tsx`. |
| `app/studio/screens/<screen>.css` | **Each screen's own styles** (see "Screen CSS" below). |
| `components/studio/liquid.ts` | Springs, `tween`, `Spring`, `animateSprings`, `rubber`, the delegated liquid press (`useLiquid`, mounted once by the shell). |
| `components/studio/Droplet.tsx` | `<Droplet>`, the stretching selection indicator. |
| `components/studio/ui.tsx` | `PageHead`, `Sheet`, `SheetError`, `ConfirmSheet`, `Switch`, `Segmented`, `Skel`, `Field`, `ErrorBoundary`. |
| `components/studio/Lightbox.tsx` | The picture view. |
| `components/studio/TimeSheet.tsx` | `TimeSheet` (wheels), `RejectSheet`. |
| `components/studio/Toasts.tsx` | Glass toasts for `showAlert` / `showError`. |
| `components/studio/chrome.ts` | `useStudioTitle`, `useStudioPortal`, `lockScroll` / `unlockScroll`, `trapTab`. |
| `components/studio/media.ts` | `ikUrl(url, w)`, `ikSrcSet(url, widths)`, `isVideoUrl(url)`. |
| `components/studio/theme.ts` | `useTheme()`, `useThemePref()`, `setThemePref(pref, from?)`. |
| `components/studio/StudioShell.tsx` | Skip link, top bar, tab bar / rail (and its `Tip` tooltips), settings, toasts, portal host, admin gate. |

## Tokens

All tokens live on `.st` (so they never reach the admin). Dark values apply
under `prefers-color-scheme: dark` unless `<html data-studio-theme="light">`,
or always with `<html data-studio-theme="dark">`. Never hard-code a colour in a
screen; use these.

| Token | Use |
| --- | --- |
| `--st-bg` | Page background, one plain colour (#f4f1ea / #171614). |
| `--st-ink`, `--st-ink-2`, `--st-ink-3` | Text: primary, secondary (64%), tertiary (40%). |
| `--st-hair` | 0.5px separators (`box-shadow: inset 0 -.5px 0 var(--st-hair)`). |
| `--st-glass`, `--st-glass-strong`, `--st-glass-thick`, `--st-glass-media` | Solid surface fills: cards, bars, sheets, chips over pictures. |
| `--st-btn-glass`, `--st-inset-bg`, `--st-chip-bg`, `--st-band`, `--st-ph` | Solid fills: secondary buttons, recessed groups, chips/counts, picker band, picture placeholder. |
| `--st-spec`, `--st-ring`, `--st-sheen`, `--st-sheen-2` | The rim: the 1px top line, the hairline, and the 1px inner lines of recessed groups. Lines only, never a gradient. |
| `--st-shadow-sm`, `--st-shadow`, `--st-shadow-lg` | Elevation. |
| `--st-accent`, `--st-on-accent` | Black / white (swap in dark). |
| `--st-pri-bg`, `--st-pri-shadow` | The primary, a flat fill (#1c1c1e light, #f2f2f7 dark): buttons, the segmented droplet, Create, badges. |
| `--st-drop-bg`, `--st-drop-shadow` | The tab bar's droplet: a flat system-gray fill. |
| `--st-cutout`, `--st-cutout-drop` | The 2px ring a badge wears where it overlaps an icon: about the bar's colour, and the droplet's on the current tab (the Queue count). |
| `--st-danger` | Failed: muted red, text and dots only. |
| `--st-scrim` | Behind sheets. |
| `--st-pv-bg`, `--st-pv-ink`, `--st-pv-ink-2`, `--st-pv-hair` | Instagram / Facebook previews (white / black like the real apps). |
| `--st-media-ink` | Text on `--st-glass-media`. |
| `--st-font` | SF on Apple devices, Inter elsewhere. |
| `--st-safe-t/-b/-l/-r`, `--st-top-h` (56px), `--st-dock-w` (124px: the rail plus its gap; the page and the top bar add the notch past 16px) | Layout. |
| `--spring-bouncy/-snappy/-gentle`, `--dur-bouncy/-snappy/-gentle` | Real springs as CSS `linear()` (set by `useLiquid`), with cubic-bezier fallbacks. Use as `transition: transform var(--dur-bouncy) var(--spring-bouncy)`. |

Old names still work (mapped): `--st-paper`, `--st-soft`, `--st-mute`,
`--st-line`, `--st-line-strong`, `--st-r`, `--st-r-lg`. `--st-blue` is gone.

## Surfaces

| Class | What |
| --- | --- |
| `.st-glass` | A solid surface (cards, groups). |
| `.st-glass-strong` | Bars and toasts. |
| `.st-glass-thick` | Sheets and pickers. |
| `.st-glass-media` / `.st-mchip` | Small solid chips over pictures (Home's "Next out" tile, a carousel's counter). Post cards keep their pictures clear. |
| `.st-inset` | A recessed group inside a surface (settings rows, results), radius 22. |
| `.st-card`, `.st-tile`, `.st-panel`, `.st-empty` | Already surfaces. |

Each surface class sets `position: relative; isolation: isolate`. There is no
sheen layer any more: `::before` is free, but never use it for a gradient.

## Liquid interaction

Any element with class **`lq`**, and automatically every `.st-btn`,
`.st-icon-btn`, `.st-chip`, `.st-tab`, `.st-tab-create`, `.st-seg > button`,
`.st-net-tabs > button`, `.st-option`, `.st-lb-btn`, gets: press squash
(`.is-pressed`), jelly spring on release, a flat press and hover tint
(`::after`, `--st-spot`) and a ripple (`.st-ripple` span). All delegated from
the `.st` root by `useLiquid` (mounted once in `StudioShell`); a press that
moves 24px lets go. Reduced motion: no squash, no ripple. These elements use
`overflow: hidden`, `transform` and `::after`; don't fight that (wrap instead).
Add `round` to a circular `.lq` for the deeper round squash.

## Text styles

`.st-eyebrow` (13/600, secondary; `<b>` inside is primary), `.st-h1` (the iOS
large title, 38px, 46px from 900px), `.st-h2` (20/700), `.st-h3` (16/700),
`.st-lede` (15/500 secondary), `.st-note` (13 secondary), `.st-danger-text`,
`.st-num`/`.st-tnum` (tabular numbers). Sections: `.st-sec` + `.st-sec-head`.
Layout helpers: `.st-stack`, `.st-stack-lg`, `.st-row`, `.st-between`,
`.st-scroll-x` (bleeds to the screen edge, snaps).

## Buttons, chips, badges

| Class | What |
| --- | --- |
| `.st-btn` | **Primary: glossy black** (glossy white in dark). 48px tall. |
| `.st-btn st-btn-ghost` (= `st-btn-glass`) | Secondary: clear glass. |
| `.st-btn st-btn-quiet` | Text button. |
| `.st-btn-sm` (44px), `.st-btn-block`, `.st-btn-danger` (red text) | Modifiers. |
| `data-busy="true"` on a `.st-btn` | Spinner, label hidden, no clicks. |
| `.st-icon-btn` | 44px glass circle (`.is-plain` without glass). |
| `.st-chip` (`.st-chip-sm`) | Glass pill, 44px; `aria-pressed="true"` turns it glossy black. |
| `.st-badge` (+ `data-tone="ink" \| "mute" \| "error"`) | 24px pill. `.st-badge-link` makes a 44x44 target. |
| `.st-dot` / `.st-sdot` (`data-tone="ok" \| "warn" \| "error" \| "live"`; `.is-failed`) | Status dots. |
| `.st-link` (`.st-link-danger`) | Underlined text link, 44px tall. |
| `.st-callout` (`data-tone="ok" \| "ink" \| "error"`) | A message block. |

Keep every tap target 44px or more.

## Inputs

`.st-input` on `input`, `textarea` (auto-grows, `field-sizing: content`) and
`select` (arrow drawn per theme). **16px text** so iOS never zooms; focus is a
2px ink ring. Wrap with `<Field label id aside? hint?>`. `.st-label`,
`.st-counter` (`data-state="near" | "over"`), `.st-search` (icon + pill input).

## Cards (visual first)

The queue card (`components/studio/queue/PostCard.tsx`, `queue.css`) is the
pattern: the picture flush on top with **nothing over it**, the words beneath.

```tsx
<article className="st-card is-flush st-queue-card" data-flip={id} data-status="waiting" id={`post-${id}`} aria-labelledby={`post-${id}-title`}>
  <Carousel className="st-card-media" media={media} label={title} story={story} bare sizes="(min-width: 900px) 360px, (min-width: 640px) 50vw, 100vw" onIndex={setSlide} />
  <div className="st-card-body">
    <span className="st-queue-pager" aria-hidden="true"><i data-on />…</span>     {/* only with 2+ pictures */}
    <button className="st-queue-open" aria-label={`Open ${title}, Waiting`} />      {/* the whole card opens the sheet */}
    <div className="st-queue-head">
      <h3 id={`post-${id}-title`} className="st-card-title">…</h3>
      <button className="st-queue-del lq round" aria-label={`Delete ${title}`}>…</button>
    </div>
    <div className="st-queue-meta">
      <p className="st-queue-facts"><span className="st-queue-status">Waiting</span> · Tomorrow 14:00 · 4 pictures</p>
      <span className="st-queue-nets" role="img" aria-label="Instagram, Facebook">…</span>
    </div>
    <p className="st-card-text">…</p>                     {/* two lines of caption */}
    <p className="st-card-error">…</p>                    {/* failed: the reason, in --st-danger */}
    <div className="st-queue-actions st-queue-foot">…</div>  {/* at most two .st-btn-sm */}
  </div>
</article>
```

- **`<Carousel bare>`**: swipe, the hover arrows and tap-to-open stay; no
  chips, counter or dots over the picture. `top` / `bottom` are ignored.
  Without `bare` the carousel draws its counter, dots and the `top` /
  `bottom` overlays (the post sheet).
- **The meta line** says what used to sit on the picture: the status word,
  when (`whenText`), what it is (`formatWord` in `queue/view.ts`: "Story",
  "Video · 24 s", "4 pictures"), and the network glyphs (on in ink, off
  faded). Each separator dot is `aria-hidden` with a spoken comma
  (`sr-only`). Home's "Latest published" cards use the same wording and the
  same resting shadow (`--st-shadow-sm`).
- **`.st-queue-pager`**: small dots in the gap under a multi-picture carousel
  (`--st-ink` for the shown picture, `--st-ink-3` for the rest).
- Resting shadow `--st-shadow-sm`, `--st-shadow` on hover; radius 24.
- **Deleting from a card**: the card leaves with its confirm sheet, so
  `PostCard`'s `onDeleting(id, neighbour)` tells `Queue`, which moves focus
  to the neighbouring card's open button (or the selected filter) once the
  card is gone. Focus never drops to the top of the page.

`.is-flush` drops the card padding and clips the picture to the card's
corners: no frame. Add `.is-loaded` to `.st-fade-img` in `onLoad` (and when
`complete` on mount). `.st-card.is-pressed` gives the card press (set it from
your own handler on the card's open button).

## Images: sizes and loading

- Always size through ImageKit: `ikUrl(url, width)` / `ikSrcSet(url)` from
  `components/studio/media.ts` (non-ImageKit URLs pass through).
- **Eager** (`loading` unset) for the first screen (the first two or three
  cards). `loading="lazy"` **only** on plain in-flow images further down,
  never on images inside animated / transformed / hidden containers (they may
  never load).
- Give `width`/`height` (or `aspect-ratio`) so nothing jumps.

## Segmented control and Droplet

```tsx
<Segmented
  label="Filter posts by status"          // or labelledBy="id"
  value={filter}
  onChange={setFilter}
  options={[{ value: "waiting", label: "Waiting", count: 4, id: "f-waiting", controls: "feed" }, …]}
  kind="tabs"                             // "tabs" (tablist) | "radio" (radiogroup)
  size="sm"                               // optional, smaller padding
  block                                   // optional, full width, equal options
/>
```

Glass capsule; the glossy droplet stretches from the old option to the new
(two edge springs). Arrow keys, Home and End move the choice; roving
tabindex. Without JS the selected option is drawn black.

`<Droplet track={ref} active={key} axis="x" | "y" className="st-droplet" />`
is the raw indicator for any custom group: put it as a child of a
`position: relative` track whose direct children carry `aria-selected` /
`aria-current="page"` / `aria-checked` / `data-active="true"`; `data-drop-skip`
on the active child hides it. The track gets `data-drop="on"` while placed.

## Sheet

```tsx
<Sheet
  open={open}
  onClose={() => setOpen(false)}         // called for Escape, backdrop, close button, swipe down
  title="Announcement"
  eyebrow="Waiting · Carousel · 6"       // optional
  subtitle="Irakli Inanishvili"          // optional
  size="large"                            // "auto" (fits content, default) | "large" (full height)
  detents                                 // with "large": also rests at a medium detent (44%)
  wide                                    // from 900px: 1040px two-column modal
  floating                                // rounded on all four corners, inset from the edges
  headerActions={<button className="st-icon-btn">…</button>}
  footer={<><button className="st-btn st-btn-ghost">Reject</button><button className="st-btn">Publish now</button></>}
>
  …scrolling content (.st-sheet-in, a grid with 16px gaps)…
</Sheet>
```

A native modal `<dialog>` (top layer, page inert, focus contained and
restored, Escape) with the iOS motion: spring up from the bottom; drag the
grabber/header, or the content from its top, with rubber-banding; a flick
snaps to the nearest detent or dismisses. From 900px a centred modal (no drag).
The page scroll is locked while open. Content mounts only while open, and
only once the dialog is shown, so its first effects measure a real box.
`footer` is pinned on glass; for in-content button rows use `.st-sheet-foot`.
Errors inside a sheet: `<SheetError error={err} />` (a toast shows over the
sheet too, but the inline error stays with the form). `ConfirmSheet` (`open onClose title body confirmLabel onConfirm`)
for yes/no. Two-column desktop layout inside a wide sheet is the screen's own
CSS (e.g. `grid-template-columns: minmax(0, 420px) minmax(0, 1fr)` at 900px).

## Lightbox

```tsx
{viewer && (
  <Lightbox
    items={post.media.map((m) => ({ url: m.url, w: m.width, h: m.height, kind: m.kind }))}
    start={viewer.index}
    origin={viewer.el}                          // the tapped slide/img (or a DOMRect): zooms out of it
    originFor={(i) => slideRefs.current[i]}     // optional: fly back into slide i on close
    onIndexChange={(i) => scrollCarouselTo(i)}  // optional
    label={post.label}
    onClose={() => setViewer(null)}             // after the closing motion; unmount then
  />
)}
```

Portalled into the Studio scope, a modal `<dialog>` (above any sheet). Swipe
between pictures, swipe down to close, double-tap / pinch / ctrl+wheel zoom
(click to zoom with a mouse, click beside to close), pan when zoomed, arrows
and Escape on the keyboard, "2 / 6" counter, open-original link, tap to hide
the chrome. Videos (`kind: "video"` or a video URL) play with their controls.

## Background

One plain colour, `--st-bg`, on the page and on the top bar (the bar only gains
its hairline as the page scrolls under it). Nothing is drawn behind the
surfaces: the blurred-artwork layer (`Ambient.tsx`, `useAmbient`) was removed
on 2026-12-03. A bar that sticks over scrolling content (the Queue's filter,
the Library's tools) paints `--st-bg` itself, so nothing shows through it.

A post with no picture shows its words where the picture would be
(`.st-queue-words` on the Queue, `.st-home-pic-none` on Home): no card is an
empty pane.

## Top bar, title, tab bar

- `PageHead` (`index?`, `section`, `title`, `lede?`, `actions?`) renders the
  large title and hands `title` to the top bar, which shows it small and
  centred once the large title has scrolled under the bar. A screen without
  `PageHead` can call `useStudioTitle("Queue")` and mark its own `<h1>` with
  `data-large-title`.
- **Phones** (and any screen under 900px wide or 540px tall, such as a phone
  in landscape): the top bar holds crow + "Studio" (home link), the small
  title, the theme button and Settings. The tab bar is a floating glass
  capsule (Home, Queue with the waiting badge, the glossy Create, Library,
  Reminders)
  with the light droplet on the current page; it compacts while scrolling
  down (scale .92, so Create stays a 44px target).
- **The rail** (`(min-width: 900px) and (min-height: 540px)`: the CSS block in
  `studio.css` and `RAIL` in `StudioShell.tsx`, keep them in step): the top
  bar shows only the small title; a floating glass column on the left holds
  the crow (home), the tabs with a vertical droplet, a 44px Create, a hairline,
  then theme, Settings and Admin ↗ at the foot. It sits at
  `max(16px, safe-l)`; `.st-main` and the top bar clear it, notch included.
  Screens do nothing.
- **Tooltips**: `Tip` in `StudioShell.tsx` wraps an icon-only control in
  `.st-tipw` and adds `.st-tip`, a small ink label (`aria-hidden`: the
  control's own `aria-label` names it). It shows after a beat on hover and at
  once on keyboard focus: above the control, under it in the top bar, beside
  the rail (clear of its glass).
- **Skip link**: `.st-skip` ("Skip to content") is the first stop for the
  keyboard and VoiceOver; it focuses `<main id="st-main" tabIndex={-1}>` and
  is drawn only while focused.
- Sticky things under the top bar: `top: calc(var(--st-safe-t) + var(--st-top-h))`.
- Bottom space for the tab bar is in `.st-main`; fixed bottom bars of a
  screen go above it: `bottom: calc(max(14px, var(--st-safe-b)) + 74px)`.

## The Cover tool's controls (`.st-mock`)

Create's Look panel reuses the admin Cover tool's `SceneControls` and
`ColorField` (`components/admin/mockup/parts.tsx`, `ColorPicker.tsx`)
inside `<div className="st-mock">`. They carry `mk-*` class hooks (`mk-sec`,
`mk-head`, `mk-title`, `mk-row`, `mk-tile`, `mk-quiet`, `mk-color`, `mk-pop`,
`mk-hue`, `mk-knob`, `mk-pick`, …) that `app/studio/screens/create.css` styles
with the tokens; those unlayered rules win over the admin's Tailwind classes.
`SceneControls`' `ui` prop (`MockupUi`: `choice`, `toggle`) swaps in the
Studio's own `Segmented` and `Switch` (`STUDIO_UI` in `PictureEditor.tsx`).
Rows and tiles: radius 16, a 0.5px hairline, hover = a `--st-chip-bg`
overlay on the fill, picked = a 2px accent ring. Escape in the colour picker
closes the picker only, never the sheet around it.

## TimeSheet

`<TimeSheet open onClose title confirmLabel initial? onPick intro? />`
(unchanged contract): a floating glass panel with suggestion chips, the
summary line, and iOS snap wheels (day / hour / minute) in Tbilisi time,
GMT+4. The day wheel reaches a year ahead. Past times are refused (the panel shakes). `onPick(at)` may be async;
errors stay in the sheet. `RejectSheet open onClose onReject` too.

## Toasts

Keep calling `showAlert(text, "success" | "error")` / `showError(err)` from
`components/admin/Alerts`. In the Studio they appear as glass capsules from
the top (the admin's corner stack stays hidden). While a modal dialog is
open, the toast host moves inside the topmost one, so toasts stay tappable
(everything outside a modal is inert). Inside an open sheet, show
outcomes in the sheet instead (`SheetError`, an inline `.st-callout`).

## Theme

`useTheme()` → `"light" | "dark"` in effect; `useThemePref()` →
`"system" | "light" | "dark"`; `setThemePref(pref, { x, y }?)` saves it on this
device (`localStorage["studio-theme"]`) and applies it (circular reveal from
the point). The layout's pre-paint script prevents a flash. Settings has
System / Light / Dark; the top bar (the rail's foot on wide screens) toggles
Light / Dark.

## Screen CSS convention

Each screen puts its own styles in `app/studio/screens/<screen>.css`
(`home.css`, `queue.css`, `create.css`, `reels.css`, `reminders.css`) and
imports it at the top of the screen's root component:

```tsx
// components/studio/queue/Queue.tsx
import "@/app/studio/screens/queue.css";
```

Rules for screen CSS: classes prefixed `st-<screen>-` (e.g.
`.st-queue-feed`), tokens only (no literal colours, no blue), surfaces via the
shared classes or the recipe (a solid token fill + `inset 0 1px 0 var(--st-spec),
var(--st-ring), var(--st-shadow)`; never `backdrop-filter`, never an rgba fill), no bezel, transform/opacity animations
with the `--spring-*` curves, `will-change` sparingly, a
`prefers-reduced-motion` fallback, and single-line rules. Don't restyle shared
classes from a screen file; extend with a modifier instead.

## Accessibility and platform rules

16px+ inputs; 44px targets; safe-area insets; visible focus (2px ink ring,
white on dark); dialogs labelled, Escape closes, focus returns; tablists with
roving tabindex; `aria-live` for changing counts and summaries; no visible
scrollbars anywhere (already global under `.st`); reduced-motion fallbacks
for every motion.
