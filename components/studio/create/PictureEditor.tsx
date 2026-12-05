"use client";

import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { showError } from "@/components/admin/Alerts";
import {
  MockupPreview,
  SceneControls,
  defaultsFor,
  useLayers,
  useShot,
  useVideoShot,
  type MockupLibrary,
  type MockupSettings,
  type MockupUi,
} from "@/components/admin/mockup/parts";
import type { MockupView } from "@/lib/mockup/compose";
import { placeholderShot, type LoadedMockup } from "@/lib/mockup/library";
import { BADGE_TIERS, anyBadgeRef, badgeDay, badgeTier, badgeValueFor, parseAnyBadge, validBadgeValue, type AnyBadge, type BadgeTier, type BadgeValueKind } from "@/lib/studio/badges";
import { FRAME_SCALE_MAX, FRAME_SCALE_MIN, FRAME_SCALE_START } from "@/lib/mockup/framed";
import { BADGE_SIZE_MAX, SHAPES, badgeBox, badgeSizeMin, badgeUrl, defaultBadge, frameScene, type MockupBadge, type MockupFormat } from "@/lib/studio/postImage";
import { LibrarySheet } from "../library/LibrarySheet";
import { ikUrl } from "../media";
import { uploadDeviceImage } from "../queue/upload";
import { Segmented, Switch } from "../ui";

// One post picture or video in the making: a screenshot (or a video, playing
// on the screen) in a licensed photo-mockup scene (the same Cover tool as the
// admin's listing covers: scene, background and device colour, framing) or
// the file as it is, and the site's award
// badge on top. Used by Create (each picture of a new post) and by the post
// sheet ("Put in a scene" / "Edit mockup" on a picture of a post).
//
// The scenes come from the mockup folder on this computer (their licence
// forbids uploading them), so scenes only work where the browser can open a
// folder: Chrome or Edge on a computer. A phone still gets the picture as it
// is and the badge.

/**
 * How one picture looks: in a scene (or as it is, null), with a badge (or
 * none). `frame`, without a scene: the picture or video set whole in the
 * middle of a background picture (its URL), in the post's shape, at `scale`
 * of it (lib/mockup/framed.ts). A scene's own background picture is
 * scene.bgImage.
 */
export type Look = { scene: MockupSettings | null; badge: MockupBadge | null; frame?: { image: string; scale: number } | null };

export const PLAIN_LOOK: Look = { scene: null, badge: null };

export type SiteAward = { slug: string; tier: string; name: string; date: string };

/**
 * A scene's starting framing for a shape. Wide is what the scenes were
 * framed for (the library's own defaults). In the other shapes the scene is
 * framed around its screen (frameScene): a scene whose flat background
 * reaches every edge is zoomed out as far as that needs (the background
 * colour continues around it); any other covers the shape, panned to the
 * screen, and is framed further by hand.
 */
export function startView(m: LoadedMockup, shape: MockupFormat, keep?: Partial<MockupView>): MockupView {
  const base = defaultsFor(m, keep);
  if (shape === "wide") return base;
  const { width, height } = SHAPES[shape];
  return { ...base, ...frameScene(m.recipe, width, height) };
}

/** The badge over the preview, placed exactly where the finished picture has it. */
function BadgeOverlay({ badge, width, height }: { badge: MockupBadge; width: number; height: number }) {
  const url = badgeUrl(badge);
  const [art, setArt] = useState<{ url: string; aspect: number | null } | null>(null);
  const known = art?.url === url ? art : null;
  const box = known?.aspect ? badgeBox(width, height, badge, known.aspect) : null;
  if (known && known.aspect === null) {
    return (
      <p className="st-pe-badge-missing" role="alert">
        This badge could not be loaded.
      </p>
    );
  }
  return (
    <img
      key={url}
      src={url}
      alt=""
      crossOrigin="anonymous"
      draggable={false}
      className="st-pe-badge"
      onLoad={(e) => setArt({ url, aspect: e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight) })}
      onError={() => setArt({ url, aspect: null })}
      style={
        box
          ? { left: `${(box.x / width) * 100}%`, top: `${(box.y / height) * 100}%`, width: `${(box.w / width) * 100}%`, height: `${(box.h / height) * 100}%` }
          : { opacity: 0, width: 1, height: 1 }
      }
    />
  );
}

/**
 * The live picture: the scene drawn in its shape, or the image as it is in
 * its own shape, with the badge where it will be.
 */
export function PicturePreview({
  lib,
  look,
  shape,
  sourceUrl,
  plainUrl,
  plainSize,
  video = false,
}: {
  lib: MockupLibrary;
  look: Look;
  shape: MockupFormat;
  /** The screenshot or video that goes into a scene (null: the scene is previewed with a placeholder). */
  sourceUrl: string | null;
  /** The picture or video as it is (shown when no scene is picked). */
  plainUrl: string | null;
  plainSize: { width: number; height: number } | null;
  /** The source is a video: it plays on the scene's screen. */
  video?: boolean;
}) {
  const scene = lib.mockups.find((m) => m.recipe.id === look.scene?.scene) ?? null;
  const still = useShot(look.scene && !video ? sourceUrl : null);
  const moving = useVideoShot(look.scene && video ? sourceUrl : null);
  const realShot = video ? moving.video : still.shot;
  const shotError = video ? moving.error : still.error;
  const placeholder = useMemo(() => (look.scene && !sourceUrl && scene ? placeholderShot(scene.recipe) : null), [look.scene, sourceUrl, scene]);
  const { layers, error: sceneError } = useLayers(scene);
  const frame = !look.scene && look.frame && plainUrl ? look.frame : null;
  const size = look.scene || frame ? SHAPES[shape] : (plainSize ?? { width: 1600, height: 900 });
  const message = look.scene
    ? lib.folder !== "ready"
      ? "Connect the mockup folder to see this scene."
      : !scene
        ? "This scene is not in the mockup folder."
        : !(realShot ?? placeholder)
          ? video
            ? "Loading the video…"
            : "Loading the screenshot…"
          : "Loading the scene…"
    : "Add a picture, or pick a scene to preview it.";
  return (
    <div className="st-pe-preview">
      <MockupPreview
        layers={layers}
        shot={realShot ?? placeholder}
        view={look.scene}
        originalUrl={!look.scene ? plainUrl : null}
        originalIsVideo={video}
        message={message}
        size={{ width: size.width, height: size.height }}
        frame={frame ? { url: ikUrl(frame.image, 1600), scale: frame.scale } : null}
      >
        {look.badge && (look.scene || plainUrl) && <BadgeOverlay badge={look.badge} width={size.width} height={size.height} />}
      </MockupPreview>
      {(shotError || sceneError) && (
        <p role="alert" className="st-note st-danger-text">
          {shotError ?? sceneError}
        </p>
      )}
    </div>
  );
}

/** Where a badge can sit: down the left edge, then down the right. */
const CORNERS: { value: MockupBadge["corner"]; label: string }[] = [
  { value: "tl", label: "Top left" },
  { value: "ml", label: "Middle left" },
  { value: "bl", label: "Bottom left" },
  { value: "tr", label: "Top right" },
  { value: "mr", label: "Middle right" },
  { value: "br", label: "Bottom right" },
];

/** A frame with its corner (or the middle of a side) filled: where the badge goes. */
function CornerGlyph({ corner }: { corner: MockupBadge["corner"] }) {
  const x = corner === "tl" || corner === "ml" || corner === "bl" ? 3.5 : 8.5;
  const y = corner === "tl" || corner === "tr" ? 3.5 : corner === "ml" || corner === "mr" ? 6 : 8.5;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1" y="1" width="14" height="14" rx="3.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity=".5" />
      <rect x={x} y={y} width="4" height="4" rx="1.2" fill="currentColor" />
    </svg>
  );
}

/** Today in Tbilisi, "2026-12-03": where a badge's date starts. */
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tbilisi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const VALUE_LABEL: Record<BadgeValueKind, string> = { day: "Date on the badge", month: "Month on the badge", year: "Year on the badge", number: "Member number" };

/**
 * The date (or First 100 number) on a badge picked from "Every badge". Typed
 * freely; the badge follows once it reads as a real value.
 */
function BadgeValue({ id, any, onValue, disabled }: { id: string; any: AnyBadge; onValue: (value: string) => void; disabled?: boolean }) {
  const kind = badgeTier(any.tier)?.value ?? "day";
  const shown = kind === "number" ? String(Number(any.value)) : any.value;
  const [draft, setDraft] = useState<{ of: string; text: string } | null>(null);
  const text = draft && draft.of === any.value ? draft.text : shown;
  const type = kind === "day" ? "date" : kind === "month" ? "month" : "number";
  return (
    <div className="st-pe-opt">
      <label htmlFor={id} className="st-pe-opt-label">
        {VALUE_LABEL[kind]}
      </label>
      <input
        id={id}
        type={type}
        className="st-input st-pe-bvalue"
        value={text}
        min={kind === "number" ? 1 : kind === "year" ? 2025 : undefined}
        max={kind === "number" ? 100 : kind === "year" ? 2100 : undefined}
        inputMode={type === "number" ? "numeric" : undefined}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          setDraft({ of: any.value, text: next });
          const value = kind === "number" && /^\d{1,3}$/.test(next) ? next.padStart(3, "0") : next;
          if (validBadgeValue(any.tier, value) && value !== any.value) onValue(value);
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  );
}

/** A badge's width share when its art is picked: the wide tag bigger, the tall spine narrow. */
const BADGE_START_SIZE: Record<MockupBadge["shape"], number> = { seal: 0.24, tag: 0.42, spine: 0.12 };

/**
 * The award badge on the picture. Every badge is always on offer: the site's
 * own awards first (the real ones, drawn by the storefront), then all six
 * badges with a date set by hand (lib/studio/badges.ts). Then its art, colour
 * and place as rows (name left, choice right) and its size as a slider, like
 * the scene controls above it.
 */
export function BadgeControls({ awards, badge, onBadge, disabled }: { awards: SiteAward[]; badge: MockupBadge | null; onBadge: (next: MockupBadge | null) => void; disabled?: boolean }) {
  const uid = useId();
  const any = badge ? parseAnyBadge(badge.award) : null;
  const size = badge ? `${Math.round(badge.size * 100)}%` : "";
  // The spine may go smaller than the seal and the tag (it is narrow).
  const min = badgeSizeMin(badge?.shape);
  const fill = badge ? Math.min(100, Math.max(0, ((badge.size - min) / (BADGE_SIZE_MAX - min)) * 100)) : 0;
  /** Another badge, keeping where it sits and how big it is; a tier comes in its own colours, as designed. */
  const pick = (award: string, theme?: MockupBadge["theme"]) => onBadge(badge ? { ...badge, award, ...(theme ? { theme } : {}) } : defaultBadge(award, theme));
  const pickTier = (tier: BadgeTier, theme: MockupBadge["theme"]) => {
    if (any?.tier === tier) return;
    // Keep the day already on the badge where the next one also carries a date.
    const day = (any && badgeDay(any)) ?? today();
    pick(anyBadgeRef(tier, badgeValueFor(tier, day)), theme);
  };
  return (
    <div className="st-pe-bctl">
      <div className="st-pe-chips" role="group" aria-label="Award badge">
        <button type="button" className="st-chip st-chip-sm" aria-pressed={badge === null} onClick={() => onBadge(null)} disabled={disabled}>
          No badge
        </button>
        {awards.map((a) => (
          <button key={a.slug} type="button" className="st-chip st-chip-sm" aria-pressed={badge?.award === a.slug} onClick={() => pick(a.slug)} disabled={disabled}>
            {a.name}
          </button>
        ))}
      </div>
      <div className="st-pe-every">
        <p id={`${uid}-every`} className="st-pe-opt-label">
          Every badge
        </p>
        <div className="st-pe-chips" role="group" aria-labelledby={`${uid}-every`}>
          {BADGE_TIERS.map((t) => (
            <button key={t.tier} type="button" className="st-chip st-chip-sm" aria-pressed={any?.tier === t.tier} onClick={() => pickTier(t.tier, t.theme)} disabled={disabled}>
              {t.name}
            </button>
          ))}
        </div>
        <p className="st-note">
          {awards.length > 0 ? "The first row is this site's own awards. " : ""}These six are drawn with the date you set and are not checked against the site&apos;s awards: put one on a site only when it holds it.
        </p>
      </div>
      {badge && any && <BadgeValue key={any.tier} id={`${uid}-value`} any={any} onValue={(value) => onBadge({ ...badge, award: anyBadgeRef(any.tier, value) })} disabled={disabled} />}
      {badge && (
        <div className="st-pe-opts">
          <div className="st-pe-opt">
            <span className="st-pe-opt-label" aria-hidden="true">
              Art
            </span>
            <Segmented
              kind="radio"
              size="sm"
              label="Badge art"
              value={badge.shape}
              onChange={(shape) => onBadge({ ...badge, shape, size: shape === badge.shape ? badge.size : BADGE_START_SIZE[shape] })}
              options={[
                { value: "seal", label: "Seal", disabled },
                { value: "tag", label: "Tag", disabled },
                { value: "spine", label: "Spine", disabled },
              ]}
            />
          </div>
          {/* The spine comes in its award's own colour only. */}
          {badge.shape !== "spine" && (
            <div className="st-pe-opt">
              <span className="st-pe-opt-label" aria-hidden="true">
                Colour
              </span>
              <Segmented
                kind="radio"
                size="sm"
                label="Badge colour"
                value={badge.theme}
                onChange={(theme) => onBadge({ ...badge, theme })}
                options={[
                  { value: "light", label: "Light", disabled },
                  { value: "dark", label: "Dark", disabled },
                ]}
              />
            </div>
          )}
          <div className="st-pe-opt">
            <span className="st-pe-opt-label" aria-hidden="true">
              Place
            </span>
            <Segmented
              kind="radio"
              size="sm"
              label="Badge place"
              value={badge.corner}
              onChange={(corner) => onBadge({ ...badge, corner })}
              options={CORNERS.map((c) => ({
                value: c.value,
                label: (
                  <>
                    <CornerGlyph corner={c.value} />
                    <span className="sr-only">{c.label}</span>
                  </>
                ),
                disabled,
              }))}
            />
          </div>
          <div className="st-pe-slider">
            <div className="st-pe-slider-head">
              <label htmlFor={`${uid}-size`} className="st-pe-opt-label">
                Size
              </label>
              <span className="st-pe-slider-value" aria-hidden="true">
                {size}
              </span>
            </div>
            <input
              id={`${uid}-size`}
              type="range"
              className="st-pe-range"
              min={min}
              max={BADGE_SIZE_MAX}
              step={0.01}
              value={badge.size}
              aria-valuetext={`${size} of the picture's width`}
              disabled={disabled}
              onChange={(e) => onBadge({ ...badge, size: Number(e.target.value) })}
              style={{ "--mk-fill": `${fill}%` } as CSSProperties}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** The Studio's own controls inside the Cover tool's: the glass segmented control and the switch. */
const STUDIO_UI: MockupUi = {
  choice: ({ label, value, options, onChange, block }) => <Segmented kind="radio" size="sm" block={block} label={label} value={value} options={options} onChange={onChange} />,
  toggle: ({ label, checked, onChange }) => <Switch label={label} checked={checked} onChange={onChange} />,
};

/**
 * The scene and its framing (the Cover tool's controls, in the Studio's
 * colours, app/studio/screens/create.css). "Original" keeps the image as it is.
 */
export function SceneFields({ lib, look, shape, onLook }: { lib: MockupLibrary; look: Look; shape: MockupFormat; onLook: (next: Look) => void }) {
  const uid = useId();
  const frame = look.frame ?? null;
  const scale = frame?.scale ?? FRAME_SCALE_START;
  const fill = ((scale - FRAME_SCALE_MIN) / (FRAME_SCALE_MAX - FRAME_SCALE_MIN)) * 100;
  return (
    <div className="st-mock">
      <SceneControls
        lib={lib}
        sceneId={look.scene?.scene ?? null}
        onScene={(m) => onLook({ ...look, scene: m ? { scene: m.recipe.id, ...startView(m, shape, look.scene ?? undefined) } : null })}
        view={look.scene}
        onView={(patch) => look.scene && onLook({ ...look, scene: { ...look.scene, ...patch } })}
        allowOriginal
        zoomOut
        ui={STUDIO_UI}
        backgroundExtra={
          look.scene && (
            <BackgroundPicture
              value={look.scene.bgImage ?? null}
              note="Covers the whole picture instead of the colour; the device's shadows fall on it."
              onChange={(bgImage) => {
                if (!look.scene) return;
                const scene = { ...look.scene, bgImage: bgImage ?? undefined };
                if (!bgImage) delete scene.bgImage;
                onLook({ ...look, scene });
              }}
            />
          )
        }
      />
      {!look.scene && (
        <section className="mk-sec st-stack" aria-labelledby={`${uid}-frame`}>
          <h3 id={`${uid}-frame`} className="mk-title admin-eyebrow">
            Background picture
          </h3>
          <BackgroundPicture
            value={frame?.image ?? null}
            note={`Sets this picture or video, whole, on a picture in the post's shape (${SHAPES[shape].ratio}).`}
            onChange={(image) => onLook({ ...look, frame: image ? { image, scale } : null })}
          />
          {frame && (
            <div className="st-pe-slider">
              <div className="st-pe-slider-head">
                <label htmlFor={`${uid}-scale`} className="st-pe-opt-label">
                  Size on the picture
                </label>
                <span className="st-pe-slider-value" aria-hidden="true">
                  {Math.round(scale * 100)}%
                </span>
              </div>
              <input
                id={`${uid}-scale`}
                type="range"
                className="st-pe-range"
                min={FRAME_SCALE_MIN}
                max={FRAME_SCALE_MAX}
                step={0.01}
                value={scale}
                aria-valuetext={`${Math.round(scale * 100)}% of the picture`}
                onChange={(e) => onLook({ ...look, frame: { ...frame, scale: Number(e.target.value) } })}
                style={{ "--mk-fill": `${fill}%` } as CSSProperties}
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * A background picture: one uploaded from this device or picked from the
 * library. Its URL is what is kept; the picture is drawn into the finished
 * picture or video when the post is saved.
 */
function BackgroundPicture({ value, note, onChange }: { value: string | null; note: string; onChange: (url: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState(false);
  const socialAuth = useAction(api.media.socialUploadAuth);
  const registerSocial = useMutation(api.media.registerSocial);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const p = await uploadDeviceImage(file, "background", socialAuth, (args) => registerSocial(args));
      onChange(p.url);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="st-pe-bgpic">
      <div className="st-pe-bgpic-row">
        <span className="st-pe-bgpic-thumb" aria-hidden="true">
          {value ? <img src={ikUrl(value, 160)} alt="" decoding="async" draggable={false} /> : null}
        </span>
        <div className="st-pe-bgpic-acts">
          <input
            ref={input}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              upload(f).finally(() => {
                if (input.current) input.current.value = "";
              });
            }}
          />
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => input.current?.click()} disabled={busy}>
            {busy ? "Uploading…" : "Upload"}
          </button>
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => setLibrary(true)} disabled={busy} aria-haspopup="dialog">
            From library
          </button>
          {value && (
            <button type="button" className="st-btn st-btn-quiet st-btn-sm" onClick={() => onChange(null)} disabled={busy}>
              Remove
            </button>
          )}
        </div>
      </div>
      <p className="st-note">{value ? note : "No picture: pick one to use as the background."}</p>
      <LibrarySheet
        open={library}
        onClose={() => setLibrary(false)}
        title="Background picture"
        max={1}
        kinds={["image"]}
        onAdd={(picked) => {
          if (picked[0]) onChange(picked[0].url);
          setLibrary(false);
        }}
      />
    </div>
  );
}
