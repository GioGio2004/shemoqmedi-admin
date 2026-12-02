"use client";

import { useMemo, useState } from "react";
import { MockupPreview, SceneControls, defaultsFor, useLayers, useShot, useVideoShot, type MockupLibrary, type MockupSettings } from "@/components/admin/mockup/parts";
import type { MockupView } from "@/lib/mockup/compose";
import { placeholderShot, type LoadedMockup } from "@/lib/mockup/library";
import { BADGE_SIZE_MAX, BADGE_SIZE_MIN, SHAPES, badgeBox, badgeUrl, defaultBadge, frameScene, type MockupBadge, type MockupFormat } from "@/lib/studio/postImage";
import { Segmented } from "../ui";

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

/** How one picture looks: in a scene (or as it is, null), with a badge (or none). */
export type Look = { scene: MockupSettings | null; badge: MockupBadge | null };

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
        This award&apos;s badge could not be loaded.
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
  const size = look.scene ? SHAPES[shape] : (plainSize ?? { width: 1600, height: 900 });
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

const CORNERS: { value: MockupBadge["corner"]; label: string; glyph: string }[] = [
  { value: "tl", label: "Top left", glyph: "↖" },
  { value: "tr", label: "Top right", glyph: "↗" },
  { value: "bl", label: "Bottom left", glyph: "↙" },
  { value: "br", label: "Bottom right", glyph: "↘" },
];

/** The award badge on the picture: which award (the site's own, highest first), its art, corner and size. */
export function BadgeControls({ awards, badge, onBadge, disabled }: { awards: SiteAward[]; badge: MockupBadge | null; onBadge: (next: MockupBadge | null) => void; disabled?: boolean }) {
  if (awards.length === 0) {
    return <p className="st-note">A site&apos;s award badge goes on the picture. Pick a site that holds an award (step 01) to add one.</p>;
  }
  return (
    <div className="st-stack">
      <div className="st-pe-chips" role="group" aria-label="Award badge">
        <button type="button" className="st-chip st-chip-sm" aria-pressed={badge === null} onClick={() => onBadge(null)} disabled={disabled}>
          No badge
        </button>
        {awards.map((a) => (
          <button
            key={a.slug}
            type="button"
            className="st-chip st-chip-sm"
            aria-pressed={badge?.award === a.slug}
            onClick={() => onBadge(badge ? { ...badge, award: a.slug } : defaultBadge(a.slug))}
            disabled={disabled}
          >
            {a.name}
          </button>
        ))}
      </div>
      {badge && (
        <>
          <div className="st-pe-row">
            <Segmented
              kind="radio"
              size="sm"
              label="Badge art"
              value={badge.shape}
              onChange={(shape) => onBadge({ ...badge, shape, size: shape === badge.shape ? badge.size : shape === "tag" ? 0.42 : 0.24 })}
              options={[
                { value: "seal", label: "Seal" },
                { value: "tag", label: "Tag" },
              ]}
            />
            <Segmented
              kind="radio"
              size="sm"
              label="Badge colour"
              value={badge.theme}
              onChange={(theme) => onBadge({ ...badge, theme })}
              options={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
            />
          </div>
          <div className="st-pe-row">
            <div className="st-pe-corners" role="group" aria-label="Badge corner">
              {CORNERS.map((c) => (
                <button key={c.value} type="button" className="st-chip st-chip-sm" aria-pressed={badge.corner === c.value} aria-label={c.label} title={c.label} onClick={() => onBadge({ ...badge, corner: c.value })}>
                  <span aria-hidden="true">{c.glyph}</span>
                </button>
              ))}
            </div>
            <label className="st-pe-size">
              <span className="st-note">Size</span>
              <input type="range" min={BADGE_SIZE_MIN} max={BADGE_SIZE_MAX} step={0.01} value={badge.size} onChange={(e) => onBadge({ ...badge, size: Number(e.target.value) })} aria-label="Badge size" />
            </label>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The scene and its framing (the Cover tool's controls, in the Studio's
 * colours). "Original" keeps the image as it is.
 */
export function SceneFields({ lib, look, shape, onLook }: { lib: MockupLibrary; look: Look; shape: MockupFormat; onLook: (next: Look) => void }) {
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
      />
    </div>
  );
}
