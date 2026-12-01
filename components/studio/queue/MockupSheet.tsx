"use client";

import "@/app/studio/screens/create.css";
import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useMockupLibrary } from "@/components/admin/mockup/parts";
import { loadShot } from "@/lib/mockup/library";
import { FEED_SHAPES, SHAPES, renderBadgedPicture, renderScenePicture, type MockupFormat } from "@/lib/studio/postImage";
import { BadgeControls, PicturePreview, SceneFields, startView, type Look } from "../create/PictureEditor";
import { Segmented, Sheet, SheetError } from "../ui";
import type { Picked, PostDetailData } from "./mediaEdit";
import { uploadMadePicture } from "./upload";

/** The feed shape closest to a picture's own (a mockup made before shapes were kept, or a plain image). */
function nearestShape(width: number | null, height: number | null): MockupFormat {
  if (!width || !height) return "portrait";
  const r = width / height;
  return FEED_SHAPES.reduce((best, s) => (Math.abs(SHAPES[s].width / SHAPES[s].height - r) < Math.abs(SHAPES[best].width / SHAPES[best].height - r) ? s : best), "portrait" as MockupFormat);
}

/**
 * The Cover tool on one picture of a post: put it in a scene (or change the
 * scene it is in), pick the shape, add the site's award badge. "Save" draws
 * the new picture, uploads it and hands it to `onSave`, which swaps it into
 * the post. Picking "Original" on a mockup puts its screenshot back.
 */
export function MockupSheet({
  open,
  onClose,
  post,
  index,
  title,
  resets,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  post: PostDetailData;
  index: number;
  title: string;
  /** What saving does to an approved, scheduled or failed post, or null. */
  resets: string | null;
  onSave: (picked: Picked) => Promise<void>;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={`Picture ${index + 1}`} subtitle={title} size="large" wide>
      {open && post.media[index]?.kind === "image" && <Editor key={`${post.id}-${index}-${post.media[index].url}`} post={post} index={index} resets={resets} onSave={onSave} onClose={onClose} />}
    </Sheet>
  );
}

function Editor({ post, index, resets, onSave, onClose }: { post: PostDetailData; index: number; resets: string | null; onSave: (picked: Picked) => Promise<void>; onClose: () => void }) {
  const lib = useMockupLibrary();
  const item = post.media[index];
  const d = post.mediaDetails[index];
  const story = post.placement === "story";
  const made = d?.mockup ?? null;
  const sourceUrl = made?.sourceUrl ?? item.url;
  const site = useQuery(api.social.site, post.listing ? { listingId: post.listing.id } : "skip");
  const socialAuth = useAction(api.media.socialUploadAuth);
  const register = useMutation(api.media.registerSocial);

  const [shape, setShape] = useState<MockupFormat>(() => (story ? "story" : made?.settings.format && made.settings.format !== "story" ? made.settings.format : nearestShape(d?.width ?? null, d?.height ?? null)));
  const [look, setLook] = useState<Look>(() => {
    if (!made) return { scene: null, badge: null };
    const { format: _format, badge, ...scene } = made.settings;
    void _format;
    // Mockups saved before "Full width" existed cover the screen.
    return { scene: { ...scene, fit: scene.fit ?? "fill" }, badge: badge ?? null };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function pickShape(next: MockupFormat) {
    if (next === shape) return;
    setShape(next);
    const m = look.scene && lib.mockups.find((x) => x.recipe.id === look.scene!.scene);
    if (m && look.scene) setLook({ ...look, scene: { scene: look.scene.scene, ...startView(m, next, look.scene) } });
  }

  const wasScene = !!made;
  const unchanged = !look.scene && !look.badge && !wasScene;
  const sceneOff = !!look.scene && lib.folder !== "ready";

  async function save() {
    setBusy(true);
    setError(null);
    try {
      let picked: Picked;
      const name = post.listing?.slug ?? "post";
      if (look.scene) {
        const m = lib.mockups.find((x) => x.recipe.id === look.scene!.scene);
        if (!m) throw new Error("This scene is not in the mockup folder.");
        const picture = await renderScenePicture(await m.load(), await loadShot(sourceUrl), look.scene, shape, look.badge);
        const settings = { ...look.scene, format: shape, ...(look.badge ? { badge: look.badge } : {}) };
        picked = await uploadMadePicture(picture, name, socialAuth, (args) => register(args), { source: sourceUrl, mockup: settings });
      } else if (look.badge) {
        const picture = await renderBadgedPicture(await loadShot(sourceUrl), look.badge);
        picked = await uploadMadePicture(picture, name, socialAuth, (args) => register(args));
      } else {
        // "Original" on a mockup: its screenshot goes back in.
        picked = { kind: "image", url: sourceUrl, role: "screenshot" };
      }
      await onSave(picked);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="st-qmk">
      <div className="st-qmk-preview">
        <PicturePreview lib={lib} look={look} shape={shape} sourceUrl={sourceUrl} plainUrl={sourceUrl} plainSize={!made && d?.width && d.height ? { width: d.width, height: d.height } : null} />
        <p className="st-note">
          {look.scene
            ? `Drawn ${SHAPES[shape].width} × ${SHAPES[shape].height} (${SHAPES[shape].ratio}) when you save.`
            : look.badge
              ? "Saved as it is, with the badge on it."
              : wasScene
                ? "Saving puts the screenshot back without a scene."
                : "Pick a scene, or add the award badge."}
        </p>
      </div>
      <div className="st-qmk-controls">
        <SheetError error={error} />
        {!story && (
          <Segmented kind="radio" size="sm" label="Shape" value={shape} onChange={pickShape} options={FEED_SHAPES.map((s) => ({ value: s, label: `${SHAPES[s].label} ${SHAPES[s].ratio}` }))} />
        )}
        <SceneFields lib={lib} look={look} shape={shape} onLook={setLook} />
        <div className="st-stack">
          <h3 className="st-h3">Award badge</h3>
          <BadgeControls awards={site?.awards ?? []} badge={look.badge} onBadge={(badge) => setLook({ ...look, badge })} />
        </div>
        {resets && <p className="st-note">{resets}</p>}
        {sceneOff && <p className="st-note st-danger-text">Connect the mockup folder to save a scene picture. Scenes work in Chrome or Edge on your computer.</p>}
        <div className="st-actions">
          <button type="button" className="st-btn st-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="st-btn" onClick={save} disabled={busy || unchanged || sceneOff} data-busy={busy}>
            {busy ? "Saving…" : "Save picture"}
          </button>
        </div>
      </div>
    </div>
  );
}
