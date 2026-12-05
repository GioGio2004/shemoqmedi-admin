"use client";

import "@/app/studio/screens/create.css";
import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useMockupLibrary } from "@/components/admin/mockup/parts";
import { loadShot } from "@/lib/mockup/library";
import { loadVideoFile, renderSceneVideo } from "@/lib/mockup/video";
import { FEED_SHAPES, SHAPES, VIDEO_SIZES, badgeBox, loadBadge, renderBadgedPicture, renderFramedPicture, renderScenePicture, type MockupFormat } from "@/lib/studio/postImage";
import { POST_VIDEO_MAX_BYTES } from "@/lib/studio/postVideo";
import { BadgeControls, PicturePreview, SceneFields, startView, type Look } from "../create/PictureEditor";
import { ShapePicker } from "../create/ShapePicker";
import { Sheet, SheetError } from "../ui";
import type { Picked, PostDetailData } from "./mediaEdit";
import { uploadMadePicture, uploadMadeVideo } from "./upload";

/** The feed shape closest to a picture's own (a mockup made before shapes were kept, or a plain image). */
function nearestShape(width: number | null, height: number | null): MockupFormat {
  if (!width || !height) return "portrait";
  const r = width / height;
  return FEED_SHAPES.reduce((best, s) => (Math.abs(SHAPES[s].width / SHAPES[s].height - r) < Math.abs(SHAPES[best].width / SHAPES[best].height - r) ? s : best), "portrait" as MockupFormat);
}

/**
 * The Cover tool on one picture or video of a post: put it in a scene (or
 * change the scene it is in), pick the shape, add the site's award badge.
 * "Save" makes the new picture or video, uploads it and hands it to
 * `onSave`, which swaps it into the post. Picking "Original" on a mockup
 * puts its screenshot or video back.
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
    <Sheet open={open} onClose={onClose} title={`${post.media[index]?.kind === "video" ? "Video" : "Picture"} ${index + 1}`} subtitle={title} size="large" wide>
      {open && post.media[index] && <Editor key={`${post.id}-${index}-${post.media[index].url}`} post={post} index={index} resets={resets} onSave={onSave} onClose={onClose} />}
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
  const videoUploadUrl = useAction(api.media.socialVideoUploadUrl);
  const registerVideo = useMutation(api.media.registerSocialVideo);
  const isVideo = item.kind === "video";
  const [progress, setProgress] = useState<number | null>(null);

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
  // Without a scene: set whole on a background picture, in the post's shape.
  const frame = !look.scene && look.frame ? look.frame : null;
  const unchanged = !look.scene && !look.badge && !frame && !wasScene;
  const sceneOff = !!look.scene && lib.folder !== "ready";

  async function save() {
    setBusy(true);
    setError(null);
    try {
      let picked: Picked;
      const name = post.listing?.slug ?? "post";
      const scene = look.scene ? lib.mockups.find((x) => x.recipe.id === look.scene!.scene) : null;
      if (look.scene && !scene) throw new Error("This scene is not in the mockup folder.");
      const settings = look.scene ? { ...look.scene, format: shape, ...(look.badge ? { badge: look.badge } : {}) } : null;
      const bgUrl = look.scene?.bgImage ?? frame?.image ?? null;
      const backdrop = bgUrl ? await loadShot(bgUrl) : null;
      if (isVideo && (look.scene || look.badge || frame)) {
        const badge = look.badge;
        const art = badge ? await loadBadge(badge) : null;
        setProgress(0);
        const video = await renderSceneVideo({
          source: await loadVideoFile(sourceUrl),
          scene: scene && look.scene ? { layers: await scene.load(), view: look.scene, backdrop } : null,
          ...(look.scene || frame ? VIDEO_SIZES[shape] : {}),
          frame: frame && backdrop ? { image: backdrop, scale: frame.scale } : null,
          badge: art && badge ? { image: art, place: (w, h) => badgeBox(w, h, badge, art.width / art.height) } : null,
          keepAudio: true,
          maxBytes: POST_VIDEO_MAX_BYTES,
          maxBitrate: 8_000_000,
          onProgress: setProgress,
        });
        setProgress(1);
        picked = await uploadMadeVideo(video, name, videoUploadUrl, (args) => registerVideo(args), settings ? { source: sourceUrl, mockup: settings } : null);
      } else if (isVideo) {
        // "Original" on a video mockup: its video goes back in.
        picked = { kind: "video", url: sourceUrl, role: "video" };
      } else if (look.scene) {
        const m = lib.mockups.find((x) => x.recipe.id === look.scene!.scene);
        if (!m) throw new Error("This scene is not in the mockup folder.");
        const picture = await renderScenePicture(await m.load(), await loadShot(sourceUrl), look.scene, shape, look.badge, backdrop);
        const settings = { ...look.scene, format: shape, ...(look.badge ? { badge: look.badge } : {}) };
        picked = await uploadMadePicture(picture, name, socialAuth, (args) => register(args), { source: sourceUrl, mockup: settings });
      } else if (frame && backdrop) {
        const picture = await renderFramedPicture(await loadShot(sourceUrl), backdrop, frame.scale, shape, look.badge);
        picked = await uploadMadePicture(picture, name, socialAuth, (args) => register(args));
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
      setProgress(null);
    }
  }

  return (
    <div className="st-qmk">
      <div className="st-qmk-preview">
        <PicturePreview
          lib={lib}
          look={look}
          shape={shape}
          sourceUrl={sourceUrl}
          plainUrl={sourceUrl}
          plainSize={!made && d?.width && d.height ? { width: d.width, height: d.height } : null}
          video={isVideo}
        />
        <p className="st-note">
          {look.scene
            ? isVideo
              ? `Made as a ${VIDEO_SIZES[shape].width} × ${VIDEO_SIZES[shape].height} MP4 with its sound when you save (keep this tab open).`
              : `Drawn ${SHAPES[shape].width} × ${SHAPES[shape].height} (${SHAPES[shape].ratio}) when you save.`
            : look.badge
              ? "Saved as it is, with the badge on it."
              : wasScene
                ? `Saving puts the ${isVideo ? "video" : "screenshot"} back without a scene.`
                : "Pick a scene, or add the award badge."}
        </p>
      </div>
      <div className="st-qmk-controls">
        <SheetError error={error} />
        {!story && (
          <ShapePicker label="Shape" value={shape} onChange={pickShape} />
        )}
        <SceneFields lib={lib} look={look} shape={shape} onLook={setLook} />
        <div className="st-stack">
          <h3 className="st-h3">Award badge</h3>
          <BadgeControls awards={site?.awards ?? []} badge={look.badge} onBadge={(badge) => setLook({ ...look, badge })} />
        </div>
        {resets && <p className="st-note">{resets}</p>}
        {sceneOff && <p className="st-note st-danger-text">Connect the mockup folder to save a scene. Scenes work in Chrome or Edge on your computer.</p>}
        <div className="st-actions">
          <button type="button" className="st-btn st-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="st-btn" onClick={save} disabled={busy || unchanged || sceneOff} data-busy={busy}>
            {busy ? (progress !== null && progress < 1 ? `Making the video ${Math.round(progress * 100)}%` : "Saving…") : isVideo ? "Save video" : "Save picture"}
          </button>
        </div>
      </div>
    </div>
  );
}
