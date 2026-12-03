"use client";

import { useId, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CheckIcon } from "../icons";
import { LibraryFilter, LibraryGrid, clockDuration, useLibrary, type LibraryFilterValue, type LibraryItem } from "../library/LibraryGrid";
import { ikUrl } from "../media";
import { Segmented, Sheet, SheetError, Skel } from "../ui";
import { MEDIA_MAX, STORY_VIDEO_MIN, isStoryShape, storyItemProblem, type Picked, type PostDetailData } from "./mediaEdit";
import { uploadDeviceImage } from "./upload";

export type PickMode = { type: "add" } | { type: "replace"; index: number };
type Source = "library" | "listing" | "device";

/**
 * Picks pictures and videos for a post: the library (everything uploaded or
 * made in the Studio, newest first, media.library: All / Pictures / Videos,
 * "Show more"), the listing's current screenshots and preview video, or an
 * image from the device (uploaded to ImageKit at once, then shown as a tile
 * to pick like the others). Add takes several (up to the post's 10); Replace
 * takes one. A story only takes a 9:16 item (3 to 60 s for a video). Only the
 * Add / Replace button saves (`onPick`); the sheet stays open with the reason
 * when it fails.
 */
export function PickSheet({ open, mode, post, title, resets, onClose, onPick }: { open: boolean; mode: PickMode; post: PostDetailData; title: string; resets: string | null; onClose: () => void; onPick: (items: Picked[]) => Promise<void> }) {
  const uid = useId();
  const first: Source = post.listing ? "listing" : "library";
  const [source, setSource] = useState<Source>(first);
  const [filter, setFilter] = useState<LibraryFilterValue>("all");
  const [chosen, setChosen] = useState<Picked[]>([]);
  const [uploaded, setUploaded] = useState<Picked[]>([]);
  const [busy, setBusy] = useState<"save" | "upload" | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Each opening starts fresh (the footer lives outside the sheet's content, so the state lives here).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSource(first);
      setFilter("all");
      setChosen([]);
      setUploaded([]);
      setError(null);
    }
  }
  const file = useRef<HTMLInputElement>(null);
  const finalAuth = useAction(api.media.socialUploadAuth);
  const register = useMutation(api.media.registerSocial);

  const lib = useLibrary(filter, open && source === "library");
  const listing = useQuery(api.social.listingMedia, open && source === "listing" && post.listing ? { id: post.id } : "skip");

  const story = post.placement === "story";
  const replacing = mode.type === "replace";
  const room = replacing ? 1 : Math.max(0, (story ? 1 : MEDIA_MAX) - post.media.length);
  const inPost = new Set(post.media.map((m) => m.url));
  // Once nothing more fits, the tiles not picked can't be picked (Replace swaps instead).
  const fullReason = replacing || chosen.length < room ? null : room === 0 ? (story ? "A story has one already." : `This post has ${MEDIA_MAX} already.`) : "That's all that fits. Tap a picked one to remove it.";
  const whyNot = story ? storyWhy : undefined;

  // The library's picks, by id (a pick is kept by its URL).
  const chosenUrls = new Set(chosen.map((c) => c.url));
  const libSelected = new Set<string>((lib.items ?? []).filter((x) => chosenUrls.has(x.url)).map((x) => x.id));
  const listingPicks: Picked[] | undefined = listing?.map((l) => ({ kind: l.kind, url: l.url, role: l.role === "preview" ? "preview" : "screenshot", width: l.width, height: l.height, durationSec: l.durationSec }));

  function toggle(p: Picked) {
    if (busy) return;
    setError(null);
    if (replacing) {
      setChosen((c) => (c[0]?.url === p.url ? [] : [p]));
      return;
    }
    setChosen((c) => (c.some((x) => x.url === p.url) ? c.filter((x) => x.url !== p.url) : c.length < room ? [...c, p] : c));
  }

  async function save(items: Picked[]) {
    setBusy("save");
    setError(null);
    try {
      await onPick(items);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function upload(f: File) {
    setBusy("upload");
    setError(null);
    let item: Picked;
    try {
      item = await uploadDeviceImage(f, title, finalAuth, (args) => register(args));
    } catch (err) {
      setError(err);
      setBusy(null);
      return;
    }
    const problem = story ? storyItemProblem(item) : null;
    if (problem) {
      setError(new Error(`${problem} Upload a 9:16 image (1080x1920).`));
      setBusy(null);
      return;
    }
    // Shown and picked, not saved: the Add / Replace button is the yes (an edit can send the post back to Waiting).
    setBusy(null);
    setUploaded((u) => [item, ...u.filter((x) => x.url !== item.url)]);
    if (replacing) setChosen([item]);
    else setChosen((c) => (c.some((x) => x.url === item.url) || c.length >= room ? c : [...c, item]));
  }

  const sources = [
    ...(post.listing ? [{ value: "listing" as const, label: "Listing", id: `${uid}-t-listing`, controls: `${uid}-panel` }] : []),
    { value: "library" as const, label: "Library", id: `${uid}-t-library`, controls: `${uid}-panel` },
    { value: "device" as const, label: "Upload", id: `${uid}-t-device`, controls: `${uid}-panel` },
  ];

  const any = busy !== null;

  const footer = (
    <>
      <button type="button" className="st-btn st-btn-ghost" onClick={onClose} disabled={any}>
        Cancel
      </button>
      <button type="button" className="st-btn" onClick={() => save(chosen)} disabled={any || chosen.length === 0} data-busy={busy === "save"}>
        {replacing ? "Replace" : chosen.length > 1 ? `Add ${chosen.length}` : "Add"}
      </button>
    </>
  );

  const pickGrid = (list: Picked[], label: string) => <PickGrid list={list} label={label} chosen={chosenUrls} inPost={inPost} whyNot={whyNot} fullReason={fullReason} onToggle={toggle} />;

  return (
    <Sheet open={open} onClose={onClose} title={mode.type === "replace" ? `Replace item ${mode.index + 1}` : "Add pictures and videos"} subtitle={title} size="large" wide footer={footer}>
      <div className="st-qp">
        <Segmented block label="Where from" value={source} onChange={(s) => setSource(s)} options={sources} />
        <SheetError error={error} />
        {resets && <p className="st-note">{resets}</p>}

        <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-t-${source}`} className="st-qp-panel">
          {source === "library" ? (
            <div className="st-stack">
              <LibraryFilter value={filter} onChange={setFilter} />
              <LibraryGrid
                items={lib.items}
                more={lib.more}
                loadingMore={lib.loadingMore}
                onMore={lib.onMore}
                capped={lib.capped}
                mode="select"
                label="Your uploads, newest first"
                filter={filter}
                selected={libSelected}
                onToggle={(x) => toggle(pickedFromLibrary(x))}
                disabledReason={whyNot}
                added={inPost}
                fullReason={fullReason}
              />
            </div>
          ) : source === "device" ? (
            <div className="st-stack">
              <div className="st-qp-device">
                <p className="st-note">A JPEG, PNG, WebP or HEIC photo. It is resized to 4096 px wide at most and kept under 5 MB.{story ? " A story needs 9:16 (1080x1920)." : ""}</p>
                <input
                  ref={file}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (f) upload(f);
                  }}
                />
                <button type="button" className="st-btn" onClick={() => file.current?.click()} disabled={any} data-busy={busy === "upload"}>
                  {uploaded.length ? "Choose another image" : "Choose an image"}
                </button>
              </div>
              {uploaded.length > 0 && pickGrid(uploaded, "Uploaded pictures")}
            </div>
          ) : listingPicks === undefined ? (
            <div className="st-lib" aria-busy="true">
              <ul className="st-lib-grid" aria-label="Listing pictures, loading">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <li key={i} className="st-lib-skel-tile" aria-hidden="true">
                    <Skel className="st-lib-skel" />
                    <Skel className="st-lib-skel-line" />
                  </li>
                ))}
              </ul>
            </div>
          ) : listingPicks.length === 0 ? (
            <p className="st-note">This listing has no screenshots yet.</p>
          ) : (
            pickGrid(listingPicks, "Listing screenshots and video")
          )}
        </div>

        {!replacing && <p className="st-note st-qp-room">{room === 0 ? (story ? "A story has one picture already." : `This post has ${MEDIA_MAX} already.`) : story ? "A story takes one 9:16 picture or video." : `Up to ${room} more.`}</p>}
      </div>
    </Sheet>
  );
}

/**
 * A library item as a pick: one made in a scene is a "mockup" (with its
 * recipe, so its scene can be edited), an uploaded video a "video", the rest
 * keep their role ("graphic", "carousel", "reel"). A scene file whose source
 * is gone (deleted, or it failed its check) is a plain file: a new scene
 * would otherwise be drawn around the old scene picture.
 */
function pickedFromLibrary(x: LibraryItem): Picked {
  const mockup = x.mockup?.sourceUrl ? x.mockup : null;
  const role = mockup ? "mockup" : x.kind === "video" && x.role === "other" ? "video" : x.role;
  return { kind: x.kind, url: x.url, role, width: x.width, height: x.height, durationSec: x.durationSec, mockup, mediaId: x.id };
}

/** The short reason under a tile a story can't take (storyItemProblem), or null. */
function storyWhy(p: Pick<Picked, "kind" | "width" | "height" | "durationSec">) {
  if (!storyItemProblem(p)) return null;
  if (p.width && p.height && !isStoryShape(p.width, p.height)) return "Not 9:16";
  return p.durationSec && p.durationSec < STORY_VIDEO_MIN ? "Under 3 s" : "Over 60 s";
}

/**
 * The listing's pictures and the device uploads, drawn like the library's
 * tiles (library.css): the picture clean, the pick its only mark, what it is
 * and its size as text under it.
 */
function PickGrid({
  list,
  label,
  chosen,
  inPost,
  whyNot,
  fullReason,
  onToggle,
}: {
  list: readonly Picked[];
  label: string;
  /** The picked URLs. */
  chosen: ReadonlySet<string>;
  inPost: ReadonlySet<string>;
  whyNot?: (p: Picked) => string | null;
  fullReason: string | null;
  onToggle: (p: Picked) => void;
}) {
  const uid = useId();
  const fullId = `${uid}-full`;
  return (
    <div className="st-lib">
      <ul className="st-lib-grid" aria-label={label}>
        {list.map((p, i) => {
          const on = chosen.has(p.url);
          const added = !on && inPost.has(p.url);
          const why = added ? "Already added" : (whyNot?.(p) ?? null);
          const blocked = !on && !why && !!fullReason;
          const off = !!why || blocked;
          const whyId = `${uid}-why-${i}`;
          return (
            <li key={p.url} className="st-lib-cell">
              <button
                type="button"
                className="st-lib-tile"
                aria-pressed={on}
                aria-disabled={off || undefined}
                aria-label={describe(p)}
                aria-describedby={why ? whyId : blocked ? fullId : undefined}
                title={why ?? (blocked && fullReason ? fullReason : undefined)}
                data-added={added || undefined}
                onClick={() => {
                  if (!off) onToggle(p);
                }}
              >
                <span className="st-lib-media" data-kind={p.kind}>
                  {p.kind === "video" ? (
                    <video src={`${p.url}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} />
                  ) : (
                    <img src={ikUrl(p.url, 360)} alt="" loading="lazy" decoding="async" draggable={false} />
                  )}
                  {on && (
                    <span className="st-lib-check" aria-hidden="true">
                      <CheckIcon size={14} />
                    </span>
                  )}
                </span>
                <span className="st-lib-cap">
                  <span className="st-lib-kind">{kindText(p)}</span>
                  {why ? (
                    <span id={whyId} className="st-lib-why">
                      {why}
                    </span>
                  ) : (
                    <span className="st-lib-date">{p.width && p.height ? `${p.width} × ${p.height}` : ""}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {fullReason && (
        <p id={fullId} hidden>
          {fullReason}
        </p>
      )}
    </div>
  );
}

function kindWord(p: Picked) {
  if (p.kind === "video") return p.role === "preview" ? "Preview video" : p.mockup ? "Scene video" : "Video";
  return p.mockup ? "Scene picture" : p.role === "screenshot" ? "Screenshot" : "Picture";
}

/** The line under a tile: "Screenshot", "Preview video · 0:24". */
function kindText(p: Picked) {
  const word = kindWord(p);
  return p.kind === "video" && p.durationSec ? `${word} · ${clockDuration(p.durationSec)}` : word;
}

/** What VoiceOver reads for a tile: "Screenshot, 1440 by 900", "Preview video, 24 seconds". */
function describe(p: Picked) {
  const word = kindWord(p);
  if (p.kind === "video") return p.durationSec ? `${word}, ${Math.round(p.durationSec)} seconds` : word;
  return p.width && p.height ? `${word}, ${p.width} by ${p.height}` : word;
}
