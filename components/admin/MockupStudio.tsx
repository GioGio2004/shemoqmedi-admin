"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { renderMockupFile, type MockupView } from "@/lib/mockup/compose";
import type { LoadedMockup } from "@/lib/mockup/library";
import { useMediaUpload } from "./MediaUpload";
import { showError } from "./Alerts";
import {
  MockupPreview,
  SceneControls,
  defaultsFor,
  useLayers,
  useMockupLibrary,
  useShot,
  type MockupSettings,
} from "./mockup/parts";

export type { MockupSettings } from "./mockup/parts";

/** The dialog frame shared by the Cover tool and the Add photos panel. */
export function StudioDialog({
  label,
  heading,
  onClose,
  dialogRef,
  preview,
  controls,
  above,
}: {
  label: string;
  heading: string;
  onClose: () => void;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  preview: React.ReactNode;
  controls: React.ReactNode;
  /** Optional row above the preview and controls (the photo strip). */
  above?: React.ReactNode;
}) {
  useEffect(() => {
    dialogRef.current?.showModal();
  }, [dialogRef]);
  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="studio-heading"
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(1320px,calc(100vw-24px))] max-w-none overflow-hidden rounded-[28px] border border-[var(--line)] bg-[var(--background)] p-0 text-[var(--foreground)] backdrop:bg-black/55"
    >
      {/* One scroll area, no scrollbar (it still scrolls with the wheel, touch and keys). */}
      <div className="max-h-[calc(100dvh-24px)] overflow-y-auto p-5 [scrollbar-width:none] md:p-7 [&::-webkit-scrollbar]:hidden">
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <div>
            <p className="admin-eyebrow">{label}</p>
            <h2 id="studio-heading" className="mt-1 text-lg font-medium tracking-[-0.02em]">
              {heading}
            </h2>
          </div>
          <button type="button" className="admin-text-link" onClick={() => dialogRef.current?.close()}>
            Close
          </button>
        </div>
        {above}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          {/* The preview stays in view while the scenes and sliders scroll. */}
          <div className="grid content-start gap-3 lg:sticky lg:top-0 lg:z-10 lg:bg-[var(--background)] lg:pb-2">{preview}</div>
          <div className="grid content-start gap-6">{controls}</div>
        </div>
      </div>
    </dialog>
  );
}

/**
 * The Cover tool on one screenshot: pick a licensed scene from the local
 * mockup folder, frame it, save. The finished 2560 x 1440 image goes to
 * `onSave`, which decides what happens to it.
 */
export function MockupStudio({
  title,
  sourceUrl,
  initial,
  fileName,
  saveLabel,
  onSave,
  onRevert,
  revertLabel = "Back to the original screenshot",
  onClose,
}: {
  title: string;
  /** The original screenshot: an ImageKit / Convex URL or a local blob: URL. */
  sourceUrl: string;
  initial: MockupSettings | null;
  fileName: string;
  saveLabel: string;
  onSave: (file: File, settings: MockupSettings) => Promise<void>;
  /** Resolves false when the admin cancelled (the tool stays open). */
  onRevert?: () => Promise<boolean | void>;
  revertLabel?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lib = useMockupLibrary();
  const { shot, error: shotError } = useShot(sourceUrl);
  const [picked, setPicked] = useState<{ id: string; view: MockupView } | null>(null);
  const [busy, setBusy] = useState<"save" | "revert" | null>(null);

  // Until the admin picks: the saved mockup's scene, else the first one.
  const start = lib.mockups.find((m) => m.recipe.id === initial?.scene) ?? lib.mockups[0] ?? null;
  const sceneId = picked?.id ?? start?.recipe.id ?? null;
  const scene = lib.mockups.find((m) => m.recipe.id === sceneId) ?? null;
  const view: MockupView | null =
    picked?.view ??
    (start ? (initial && initial.scene === start.recipe.id ? { ...initial, fit: initial.fit ?? "fill" } : defaultsFor(start)) : null);
  const { layers, error: sceneError } = useLayers(scene);

  const pickScene = (m: LoadedMockup | null) => m && setPicked({ id: m.recipe.id, view: defaultsFor(m, view ?? undefined) });
  const patch = (p: Partial<MockupView>) => sceneId && view && setPicked({ id: sceneId, view: { ...view, ...p } });

  async function save() {
    if (!scene || !layers || !shot || !view || busy) return;
    setBusy("save");
    try {
      const file = await renderMockupFile(layers, shot, view, fileName);
      await onSave(file, { scene: scene.recipe.id, ...view });
      dialog.current?.close();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  }

  async function revert() {
    if (busy || !onRevert) return;
    setBusy("revert");
    try {
      if ((await onRevert()) !== false) dialog.current?.close();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  }

  const message = lib.folder !== "ready" ? "Connect the mockup folder to start (right)." : !shot ? "Loading the screenshot…" : !layers ? "Loading the scene…" : "";

  return (
    <StudioDialog
      label={`Cover tool · ${title}`}
      heading={initial ? "Edit the mockup" : "Make a mockup"}
      onClose={onClose}
      dialogRef={dialog}
      preview={
        <>
          <MockupPreview layers={layers} shot={shot} view={view} message={message} />
          <p className="text-xs opacity-60">
            Saved at 2560 × 1440 (the site&apos;s 16:9 card), as WebP. The original screenshot is kept, so you can change
            this or go back any time.
          </p>
          {(shotError || sceneError) && (
            <p role="alert" className="text-xs font-medium">
              {shotError ?? sceneError}
            </p>
          )}
        </>
      }
      controls={
        <>
          <SceneControls lib={lib} sceneId={sceneId} onScene={pickScene} view={view} onView={patch} />
          {lib.folder === "ready" && (
            <div className="grid gap-2">
              <button type="button" className="admin-button" disabled={!layers || !shot || busy !== null} onClick={save}>
                {busy === "save" ? "Saving…" : saveLabel}
              </button>
              {onRevert && (
                <button type="button" className="admin-button admin-button-secondary" disabled={busy !== null} onClick={revert}>
                  {busy === "revert" ? "Putting it back…" : revertLabel}
                </button>
              )}
            </div>
          )}
        </>
      }
    />
  );
}

type Listing = NonNullable<FunctionReturnType<typeof api.listings.reviewDetail>>;
export type MockupInfo = Listing["coverMockup"];

/** An image already on a listing (edit page): a screenshot, or a mockup being edited. */
export type MockupTarget = {
  id: Listing["coverId"];
  url: string;
  title: string;
  /** File name part: "cover", "screenshot-3" */
  fileLabel: string;
  mockup: MockupInfo;
};

/** The Cover tool on the listing edit page: saving uploads the mockup and puts it in place. */
export function ListingMockupStudio({
  listingId,
  slug,
  target,
  onClose,
}: {
  listingId: Id<"listings">;
  slug: string;
  target: MockupTarget;
  onClose: () => void;
}) {
  const upload = useMediaUpload();
  const apply = useMutation(api.listings.applyMockup);
  const revert = useMutation(api.listings.revertMockup);
  return (
    <MockupStudio
      title={target.title}
      sourceUrl={target.mockup?.sourceUrl ?? target.url}
      initial={target.mockup?.settings ?? null}
      fileName={`${target.fileLabel}-mockup.png`}
      saveLabel={target.mockup ? "Save changes" : "Save as this image"}
      onSave={async (file, settings) => {
        const composite = await upload(file, { site: slug, label: `${target.fileLabel}-mockup` });
        await apply({ id: listingId, target: target.id, composite, mockup: settings });
      }}
      onRevert={
        target.mockup
          ? async () => {
              if (!confirm("Put the original screenshot back? The mockup is deleted.")) return false;
              await revert({ id: listingId, target: target.id });
            }
          : undefined
      }
      onClose={onClose}
    />
  );
}
