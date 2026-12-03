"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { showAlert, showError } from "@/components/admin/Alerts";
import { uploadPostVideo } from "@/lib/studio/postVideo";
import type { PostActions } from "@/lib/studio/queue";
import { useMedia } from "../hooks";
import { AlertIcon, PlusIcon, ReelIcon, TrashIcon } from "../icons";
import { Lightbox } from "../Lightbox";
import { ikUrl } from "../media";
import { ConfirmSheet, Segmented, SheetError, Skel } from "../ui";
import { EarlierGlyph, GripGlyph, LaterGlyph, PlayGlyph } from "./glyphs";
import {
  addProblem,
  appendItems,
  cleanItem,
  editResetText as resetText,
  itemKeys,
  itemNotes,
  itemTitle,
  mockupLabel,
  moveItem,
  optimisticDetail,
  removeItem,
  removeNote,
  replaceItem,
  storyItemProblem,
  storySwitch,
  type MediaItem,
  type Picked,
  type PostDetailData,
} from "./mediaEdit";
import { MockupSheet } from "./MockupSheet";
import { PickSheet, type PickMode } from "./PickSheet";

type Edit = { media?: MediaItem[]; placement?: "feed" | "story" };
type Ask = { title: string; body: ReactNode; label: string; edit: Edit; base: string[]; picked: Picked[]; done: string };

/** Sizes and mockup recipes of the files being saved, by URL, for the optimistic copy of the post (known before the server answers). */
const saving = new Map<string, Picked>();

/**
 * The post sheet's media editor (docs/post-editing.md): each image or video
 * with Open, Put in a scene / Edit mockup (the Cover tool, MockupSheet),
 * Replace, Move earlier / later (or drag, with a mouse), Remove; Add: listing
 * screenshots, recent pictures or an image from the device, and Upload
 * video; the Feed / Story switch. Every
 * change saves at once through social.update with the whole media list (and
 * the list it was made from, so an edit over a newer version is refused),
 * shown at once (optimistic). A change to an approved, scheduled or failed
 * post sends it back to Waiting: asked first. Returns the section for the
 * sheet's body and the sheets it opens (rendered beside the post sheet, not
 * inside it).
 */
export function useMediaEditor({ detail, actions, title, locked }: { detail: PostDetailData | undefined; actions: PostActions; title: string; locked: boolean }) {
  const uid = useId();
  const update = useMutation(api.social.update).withOptimisticUpdate((store, args) => {
    const cur = store.getQuery(api.social.get, { id: args.id });
    if (!cur) return;
    const next = optimisticDetail(cur, { media: args.media, placement: args.placement }, [...saving.values()]);
    store.setQuery(api.social.get, { id: args.id }, next);
    for (const { args: qa, value } of store.getAllQueries(api.social.queue)) {
      if (!value?.some((p) => p.id === args.id)) continue;
      store.setQuery(
        api.social.queue,
        qa,
        value.map((p) => (p.id === args.id ? { ...p, media: next.media, placement: next.placement } : p)),
      );
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pick, setPickState] = useState<{ open: boolean; mode: PickMode }>({ open: false, mode: { type: "add" } });
  const setPick = (mode: PickMode | null) => setPickState((p) => (mode ? { open: true, mode } : { ...p, open: false }));
  const [viewer, setViewer] = useState<{ index: number; el: HTMLElement } | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const thumbs = useRef(new Map<number, HTMLElement>());
  // Move buttons by item key ("<key> earlier" / "<key> later"), and where focus goes once a move or remove is saved.
  const moveBtns = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<{ type: "move"; key: string; dir: "earlier" | "later" } | { type: "remove"; index: number } | null>(null);
  const mouse = useMedia("(pointer: fine)");
  const videoUploadUrl = useAction(api.media.socialVideoUploadUrl);
  const registerVideo = useMutation(api.media.registerSocialVideo);
  const videoInput = useRef<HTMLInputElement>(null);
  // What the video upload is doing ("Converting 40%"), while it runs.
  const [uploading, setUploading] = useState<string | null>(null);
  // The picture open in the Cover tool.
  const [mock, setMock] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });

  const editable = actions.edit && !!detail;
  const off = locked || busy || uploading !== null;

  /** Saves the edit; throws (after showing it) so a confirm sheet stays open with the reason. */
  async function apply(edit: Edit, base: string[], picked: Picked[], done: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setHint(null);
    for (const p of picked) saving.set(p.url, p);
    try {
      await update({ id: detail.id, ...edit, baseMedia: base });
      showAlert(actions.editResets ? `${done} The post is back in Waiting.` : done, "success");
    } catch (err) {
      showError(err);
      setError(err);
      throw err;
    } finally {
      for (const p of picked) saving.delete(p.url);
      setBusy(false);
    }
  }

  /** A change: asked first when it is destructive (`confirm`) or sends the post back to waiting. `picked`: what new items are, for the optimistic copy. */
  function change(edit: Edit, done: string, confirm?: { title: string; body: ReactNode; label: string }, picked: Picked[] = []) {
    if (!detail) return;
    // The media the edit was made from: refused by the server if the post changed meanwhile.
    const base = detail.media.map((m) => m.url);
    if (confirm || actions.editResets) {
      const reset = actions.editResets ? resetText(detail.status) : null;
      setAsk({
        title: confirm?.title ?? "Back to Waiting?",
        body: (
          <>
            {confirm?.body}
            {confirm?.body && reset ? " " : null}
            {reset}
          </>
        ),
        label: confirm?.label ?? "Save",
        edit,
        base,
        picked,
        done,
      });
      return;
    }
    apply(edit, base, picked, done).catch(() => {});
  }

  const media = detail?.media ?? [];
  const details = detail?.mediaDetails ?? [];
  const story = detail?.placement === "story";
  const instagram = !!detail?.captions.instagram?.trim();
  const tooMany = detail ? addProblem(media.length, story) : null;
  const keys = itemKeys(media);

  /** Upload video: sent to R2 (converted to MP4 here when it has to be), then added to the post. */
  async function addVideo(file: File | undefined) {
    if (!file || !detail) return;
    setError(null);
    setHint(null);
    try {
      setUploading("Reading the video…");
      const v = await uploadPostVideo(file, detail.listing?.slug ?? "post", videoUploadUrl, (args) => registerVideo(args), setUploading);
      const pick: Picked = { kind: "video", url: v.url, role: "video", width: v.width, height: v.height, durationSec: v.durationSec };
      const problem = story ? storyItemProblem(pick) : null;
      if (problem) throw new Error(problem);
      change({ media: appendItems(media, [pick]) }, "Video added.", undefined, [pick]);
    } catch (err) {
      showError(err);
      setError(err);
    } finally {
      setUploading(null);
    }
  }

  // Keyboard and screen-reader focus stays with the item that moved (or the next one after a remove), once the buttons are enabled again.
  useEffect(() => {
    const f = refocus.current;
    if (!f || busy || ask) return;
    refocus.current = null;
    if (f.type === "remove") {
      thumbs.current.get(Math.min(f.index, media.length - 1))?.focus();
      return;
    }
    const at = keys.indexOf(f.key);
    if (at < 0) return;
    const dir = f.dir === "earlier" ? (at === 0 ? "later" : "earlier") : at === media.length - 1 ? "earlier" : "later";
    moveBtns.current.get(`${f.key} ${dir}`)?.focus();
  });

  function move(from: number, to: number, dir?: "earlier" | "later") {
    if (from === to || to < 0 || to >= media.length) return;
    if (dir) refocus.current = { type: "move", key: keys[from], dir };
    change({ media: moveItem(media.map(cleanItem), from, to) }, `Moved to place ${to + 1}.`);
  }

  function remove(i: number) {
    const last = media.length === 1;
    refocus.current = { type: "remove", index: i };
    change({ media: removeItem(media.map(cleanItem), i) }, "Removed.", {
      title: `Remove ${itemTitle(media[i], details[i]).toLowerCase()}?`,
      body: last ? (story ? "The story has no picture until you add one." : "The post has no picture left; Instagram needs one.") : removeNote(media[i], details[i], !!detail?.listing),
      label: "Remove",
    });
  }

  function placement(next: "feed" | "story") {
    if (!detail || next === detail.placement) return;
    if (next === "feed") {
      change({ placement: "feed" }, "Now a feed post.");
      return;
    }
    const s = storySwitch(media, details);
    if (s.type === "no") {
      setHint(s.reason);
      return;
    }
    if (s.type === "pick") {
      change({ placement: "story", media: s.media }, "Now a story.", {
        title: "Make it a story?",
        body: `A story is one 9:16 picture: item ${s.index + 1} stays and the other ${s.drops} ${s.drops === 1 ? "is" : "are"} removed.`,
        label: "Make it a story",
      });
      return;
    }
    change(s.media.length === media.length ? { placement: "story" } : { placement: "story", media: s.media }, "Now a story.");
  }

  // From the pick sheet, which says when the post goes back to Waiting (its Add / Replace is the yes).
  async function picked(mode: PickMode, items: Picked[]) {
    if (!items.length || !detail) return;
    const base = detail.media.map((m) => m.url);
    if (mode.type === "replace") await apply({ media: replaceItem(media, mode.index, items[0]) }, base, items, "Replaced.");
    else await apply({ media: appendItems(media, items) }, base, items, items.length === 1 ? "Added." : `Added ${items.length}.`);
    setPick(null);
  }

  const section = !actions.edit ? null : (
    <section className="st-queue-sec" aria-labelledby={`${uid}-h`}>
      <div className="st-sec-head">
        <h3 className="st-h3" id={`${uid}-h`}>
          Media
          {detail && <span className="st-qm-count st-tnum">{`${media.length} of ${story ? 1 : 10}`}</span>}
        </h3>
        {detail && (
          <Segmented
            kind="radio"
            size="sm"
            label="Where it shows"
            value={detail.placement}
            onChange={placement}
            options={[
              { value: "feed", label: "Feed", disabled: off },
              { value: "story", label: "Story", disabled: off },
            ]}
          />
        )}
      </div>

      <SheetError error={error} />
      {hint && (
        <p className="st-callout" role="status">
          <AlertIcon size={18} />
          <span>{hint}</span>
        </p>
      )}
      {detail?.instagramProblem && !story && (
        <p className="st-callout" data-tone="error">
          <AlertIcon size={18} />
          <span>{detail.instagramProblem} Approval refuses it until this is fixed.</span>
        </p>
      )}

      {!detail ? (
        <div className="st-inset st-qm-list" aria-hidden="true">
          <div className="st-qm-item">
            <Skel className="st-qm-thumb" />
            <Skel className="st-skel-text" />
          </div>
        </div>
      ) : media.length === 0 ? (
        <p className="st-note">{story ? "No picture yet: add one 9:16 image or video." : "No pictures yet. Add pictures or a video."}</p>
      ) : (
        <ol className="st-inset st-qm-list" aria-label="Media in posting order" aria-busy={busy || undefined}>
          {media.map((m, i) => {
            const d = details[i];
            const name = itemTitle(m, d);
            const notes = itemNotes(m, d, { instagram, story });
            const label = mockupLabel(m, d);
            const dragging = drag?.from === i;
            const over = drag && drag.over === i && drag.from !== i ? (drag.from < i ? "after" : "before") : undefined;
            return (
              <li
                key={keys[i]}
                className="st-qm-item"
                data-drag={dragging || undefined}
                data-over={over}
                draggable={mouse && !off && media.length > 1}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", String(i));
                  setDrag({ from: i, over: i });
                }}
                onDragOver={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  if (drag.over !== i) setDrag({ ...drag, over: i });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag) move(drag.from, i);
                  setDrag(null);
                }}
                onDragEnd={() => setDrag(null)}
              >
                <button
                  type="button"
                  className="st-qm-thumb"
                  ref={(el) => {
                    if (el) thumbs.current.set(i, el);
                    else thumbs.current.delete(i);
                  }}
                  onClick={(e) => setViewer({ index: i, el: e.currentTarget })}
                  aria-label={`Open item ${i + 1}: ${name}`}
                >
                  {m.kind === "video" ? (
                    <>
                      <video src={m.url} muted playsInline preload="metadata" />
                      <span className="st-qm-play" aria-hidden="true">
                        <PlayGlyph size={16} />
                      </span>
                    </>
                  ) : (
                    <img src={ikUrl(m.url, 200)} alt="" draggable={false} decoding="async" />
                  )}
                </button>
                <div className="st-qm-tx">
                  <b>
                    <span className="st-tnum">{i + 1}.</span> {name}
                  </b>
                  {notes.length > 0 && <small>{notes.join(" · ")}</small>}
                </div>
                {mouse && media.length > 1 && (
                  <span className="st-qm-grip" aria-hidden="true" title="Drag to move">
                    <GripGlyph size={18} />
                  </span>
                )}
                <div className="st-qm-acts">
                  {label && (
                    <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => setMock({ open: true, index: i })} disabled={off}>
                      {label}
                    </button>
                  )}
                  <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => setPick({ type: "replace", index: i })} disabled={off}>
                    Replace
                  </button>
                  <span className="st-qm-moves">
                    <button
                      type="button"
                      className="st-icon-btn is-plain"
                      ref={(el) => {
                        if (el) moveBtns.current.set(`${keys[i]} earlier`, el);
                        else moveBtns.current.delete(`${keys[i]} earlier`);
                      }}
                      onClick={() => move(i, i - 1, "earlier")}
                      disabled={off || i === 0}
                      aria-label={`Move ${i + 1} earlier`}
                    >
                      <EarlierGlyph size={20} />
                    </button>
                    <button
                      type="button"
                      className="st-icon-btn is-plain"
                      ref={(el) => {
                        if (el) moveBtns.current.set(`${keys[i]} later`, el);
                        else moveBtns.current.delete(`${keys[i]} later`);
                      }}
                      onClick={() => move(i, i + 1, "later")}
                      disabled={off || i === media.length - 1}
                      aria-label={`Move ${i + 1} later`}
                    >
                      <LaterGlyph size={20} />
                    </button>
                    <button type="button" className="st-icon-btn is-plain st-qm-remove" onClick={() => remove(i)} disabled={off} aria-label={`Remove ${i + 1}`}>
                      <TrashIcon size={20} />
                    </button>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {detail && (
        <div className="st-qm-add">
          {tooMany ? (
            <p className="st-note">{tooMany}</p>
          ) : (
            <>
              <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => setPick({ type: "add" })} disabled={off}>
                <PlusIcon size={17} /> Add pictures or videos
              </button>
              <input
                ref={videoInput}
                type="file"
                accept="video/mp4,video/quicktime,video/*"
                hidden
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  addVideo(f).finally(() => {
                    if (videoInput.current) videoInput.current.value = "";
                  });
                }}
              />
              <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => videoInput.current?.click()} disabled={off} data-busy={uploading !== null || undefined}>
                <ReelIcon size={17} /> Upload video
              </button>
              {uploading && (
                <span className="st-note" role="status">
                  {uploading}
                </span>
              )}
            </>
          )}
        </div>
      )}
      {actions.editResets && <p className="st-note">A change here sends this post back to Waiting (a schedule is cancelled).</p>}
    </section>
  );

  const sheets = (
    <>
      <ConfirmSheet
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={ask?.title ?? ""}
        body={ask?.body ?? null}
        confirmLabel={ask?.label ?? "Save"}
        onConfirm={() => (ask ? apply(ask.edit, ask.base, ask.picked, ask.done) : undefined)}
      />
      {detail && (
        <PickSheet
          open={pick.open}
          mode={pick.mode}
          post={detail}
          title={title}
          resets={actions.editResets ? resetText(detail.status) : null}
          onClose={() => setPick(null)}
          onPick={(items) => picked(pick.mode, items)}
        />
      )}
      {detail && (
        <MockupSheet
          open={mock.open}
          onClose={() => setMock((m) => ({ ...m, open: false }))}
          post={detail}
          index={mock.index}
          title={title}
          resets={actions.editResets ? resetText(detail.status) : null}
          onSave={(item) => apply({ media: replaceItem(media, mock.index, item) }, detail.media.map((m) => m.url), [item], "Picture saved.")}
        />
      )}
      {viewer && detail && (
        <Lightbox
          items={media.map((m, i) => ({ url: m.url, kind: m.kind, w: details[i]?.width ?? undefined, h: details[i]?.height ?? undefined }))}
          start={viewer.index}
          origin={viewer.el}
          originFor={(i) => thumbs.current.get(i) ?? null}
          label={title}
          onClose={() => setViewer(null)}
        />
      )}
    </>
  );

  return { section, sheets, editable };
}
