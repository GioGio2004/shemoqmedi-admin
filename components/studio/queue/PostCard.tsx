"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { NETWORK_LABEL, captionsDiffer, type Captions, type Network } from "@/lib/studio/captions";
import { captionDrafts, staleCaptionDraft } from "@/lib/studio/queue";
import { useDraft } from "../hooks";
import { ExternalIcon, TrashIcon } from "../icons";
import { Lightbox } from "../Lightbox";
import { Carousel, type CarouselControl } from "./Carousel";
import { usePostControls } from "./controls";
import { NetGlyph } from "./glyphs";
import { firstVideoIndex } from "./mediaEdit";
import { captionTitle, coverWords, excerpt, formatWord, networkStates, postTitle, statusKey, statusWord, whenText, type Channels, type Post, type StatusKey } from "./view";

export type { Post } from "./view";

/**
 * A post's caption edits not saved yet. They live outside the card and the
 * sheet (lib/studio/queue.ts captionDrafts): a tab switch, closing the sheet
 * or the post moving tabs remounts them, and the edits are still there (also
 * after a reload). A draft that no longer applies is dropped.
 */
export function useCaptionDraft(post: Post) {
  const kept = useDraft(captionDrafts, post.id);
  const stale = staleCaptionDraft(kept, post);
  const draft = stale ? null : kept;
  useEffect(() => {
    if (stale) captionDrafts.set(post.id, null);
  }, [stale, post.id]);
  const setDraft = useCallback((next: Captions | null) => captionDrafts.set(post.id, next), [post.id]);
  const captions = draft ?? post.captions;
  const dirty = draft !== null && captionsDiffer(draft, post.captions);
  return { draft, setDraft, captions, dirty };
}

/** Where the detail sheet opens from: the card's picture (for the shared-element motion) and its slide. */
export type OpenFrom = { el: HTMLElement | null; index: number };

/** When it goes (or went), for the meta line; left out where the status word already says it all. */
function whenFor(post: Post, key: StatusKey, now: number) {
  if (key === "waiting" || key === "scheduled" || (key === "sent" && post.sentAt)) return whenText(post, key, now);
  return null;
}

/**
 * One post, picture first: the graphic flush at the top with nothing over it
 * (swipe the carousel, tap a picture for the picture view; small dots under a
 * carousel say which picture shows), then the title with a quiet delete
 * button, one meta line (status, when, what it is, the networks), two lines
 * of caption and at most two actions. Tapping the card opens the detail sheet.
 * `onDeleting` names the card's neighbour as it is deleted: the card leaves
 * with its confirm sheet, and the queue moves focus there.
 */
export function PostCard({
  post,
  now,
  channels,
  eager,
  onOpen,
  onDeleting,
}: {
  post: Post;
  now: number;
  channels: Channels;
  eager: boolean;
  onOpen: (post: Post, from: OpenFrom) => void;
  onDeleting?: (id: string, neighbour: string | null) => void;
}) {
  const c = usePostControls(post, now, {
    onDeleted: () => {
      const el = document.getElementById(`post-${post.id}`);
      const next = (el?.nextElementSibling ?? el?.previousElementSibling) as HTMLElement | null;
      onDeleting?.(post.id, next?.dataset.flip ?? null);
    },
  });
  const { captions, dirty } = useCaptionDraft(post);
  const article = useRef<HTMLElement>(null);
  const car = useRef<CarouselControl>(null);
  const [slide, setSlide] = useState(0);
  const [near, setNear] = useState(eager);
  const [viewer, setViewer] = useState<{ index: number; el: HTMLElement } | null>(null);
  // A video's length shows in the meta line (read from the video once it loads).
  const reelAt = firstVideoIndex(post.media);
  const [reelSec, setReelSec] = useState<{ url: string; sec: number } | null>(null);
  const reelUrl = reelAt >= 0 ? post.media[reelAt].url : null;

  // Pictures load once the card comes within a screen or so.
  useEffect(() => {
    const el = article.current;
    if (near || !el) return;
    if (typeof IntersectionObserver === "undefined") {
      const t = window.setTimeout(() => setNear(true), 0);
      return () => window.clearTimeout(t);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const { actions, busy } = c;
  const key = statusKey(post, actions);
  const story = post.placement === "story";
  const title = postTitle(post, captions);
  const titleId = `post-${post.id}-title`;
  // No picture: the post's words stand where the picture would (and the excerpt under the title would only repeat them).
  const words = post.media.length === 0 ? coverWords(captions) : "";
  const text = story || words ? "" : excerpt(captions, title === captionTitle(captions));
  const nets = networkStates(post, captions, channels);
  const facts = [whenFor(post, key, now), formatWord(post, reelSec?.url === reelUrl ? reelSec.sec : null)].filter((f): f is string => !!f);
  const off = busy !== null || dirty;

  const open = () => onOpen(post, { el: car.current?.media(car.current.index()) ?? null, index: car.current?.index() ?? 0 });
  // The card's press waits a beat on touch (like iOS), so scrolling the feed doesn't squash every card it passes.
  const pressTimer = useRef(0);
  const press = (on: boolean, touch = false) => {
    window.clearTimeout(pressTimer.current);
    if (on && touch) pressTimer.current = window.setTimeout(() => article.current?.classList.add("is-pressed"), 90);
    else article.current?.classList.toggle("is-pressed", on);
  };

  return (
    <article
      ref={article}
      className="st-card is-flush st-queue-card"
      data-flip={post.id}
      data-status={key}
      data-busy={busy !== null && busy !== "save" ? "true" : undefined}
      id={`post-${post.id}`}
      aria-labelledby={titleId}
    >
      {post.media.length > 0 && (
        <Carousel
          control={car}
          className="st-card-media"
          media={post.media}
          label={title}
          story={story}
          eager={eager}
          near={near}
          bare
          sizes="(min-width: 900px) 360px, (min-width: 640px) 50vw, 100vw"
          onVideoMeta={(i, sec) => {
            if (i === reelAt && reelUrl) setReelSec({ url: reelUrl, sec });
          }}
          onIndex={setSlide}
          onOpen={(index, el) => setViewer({ index, el })}
        />
      )}
      {words && (
        // For the mouse and the finger only: the "Open …" button below is the one the keyboard and VoiceOver reach.
        <button type="button" className="st-card-media st-queue-words" tabIndex={-1} aria-hidden="true" onClick={open}>
          <span>{words}</span>
        </button>
      )}

      <div className="st-card-body">
        {post.media.length > 1 && (
          <span className="st-queue-pager" aria-hidden="true">
            {post.media.map((m, i) => (
              <i key={`${m.url}-${i}`} data-on={i === slide || undefined} />
            ))}
          </span>
        )}
        <button
          type="button"
          className="st-queue-open"
          aria-label={`Open ${title}, ${statusWord(key)}`}
          onClick={open}
          onPointerDown={(e) => press(true, e.pointerType === "touch")}
          onPointerUp={() => press(false)}
          onPointerCancel={() => press(false)}
          onPointerLeave={() => press(false)}
        />
        <div className="st-queue-head">
          <h3 id={titleId} className="st-card-title">
            {title}
          </h3>
          {/* Same rule as the sheet's Delete post: not while it publishes or another action runs. */}
          <button type="button" className="st-queue-del lq round" aria-label={`Delete ${title}`} onClick={c.askDelete} disabled={busy !== null || actions.publishing}>
            <TrashIcon size={19} />
          </button>
        </div>
        <div className="st-queue-meta">
          <p className="st-queue-facts">
            <span className="st-queue-status">{statusWord(key)}</span>
            {facts.map((f, i) => (
              <Fragment key={i}>
                {"\u00a0"}
                {/* A dot on screen, a pause for VoiceOver. */}
                <span className="st-queue-sep">
                  <span aria-hidden="true">·</span>
                  <span className="sr-only">,</span>
                </span>{" "}
                <span className="st-tnum">{f}</span>
              </Fragment>
            ))}
          </p>
          <span className="st-queue-nets" role="img" aria-label={nets.map((n) => n.label).join(", ")}>
            {nets.map((n) => (
              <span key={n.network} className="st-queue-ng" data-on={n.on || undefined}>
                <NetGlyph network={n.network} size={14} />
              </span>
            ))}
          </span>
        </div>
        {text && <p className="st-card-text">{text}</p>}
        {key === "failed" && <p className="st-card-error">{post.error ?? "Publishing failed."}</p>}
        {key === "rejected" && post.note && <p className="st-note st-queue-note">Note: {post.note}</p>}
        <CardActions post={post} status={key} c={c} dirty={dirty} off={off} onOpen={open} />
      </div>

      {c.sheets}
      {viewer && (
        <Lightbox
          items={post.media.map((m) => ({ url: m.url, kind: m.kind }))}
          start={viewer.index}
          origin={viewer.el}
          originFor={(i) => car.current?.media(i) ?? null}
          onIndexChange={(i) => car.current?.go(i, false)}
          label={title}
          onClose={() => setViewer(null)}
        />
      )}
    </article>
  );
}

/**
 * At most two, at the foot of the card: Schedule + Publish, Move time +
 * Publish now, Details + Retry, Retry or View for a sent post, or the
 * publishing line. Where it went and when is already in the meta line.
 */
function CardActions({ post, status, c, dirty, off, onOpen }: { post: Post; status: StatusKey; c: ReturnType<typeof usePostControls>; dirty: boolean; off: boolean; onOpen: () => void }) {
  const { actions, busy } = c;
  if (actions.publishing) return <p className="st-note st-queue-foot">Publishing now. Videos can take a few minutes; the results show here.</p>;
  if (dirty && actions.edit) {
    return (
      <div className="st-queue-actions st-queue-foot">
        <p className="st-note">Unsaved caption edits. Save or discard them first.</p>
        <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={onOpen}>
          Review edits
        </button>
      </div>
    );
  }
  if (status === "sent") {
    const link = post.results.find((r) => r.status === "sent" && r.url);
    if (actions.retry) {
      return (
        <div className="st-queue-actions st-queue-foot">
          <button type="button" className="st-btn st-btn-sm" onClick={c.retry} disabled={off} data-busy={busy === "retry"}>
            Retry
          </button>
        </div>
      );
    }
    if (!link?.url) return null;
    return (
      <div className="st-queue-actions st-queue-foot">
        <a className="st-btn st-btn-ghost st-btn-sm" href={link.url} target="_blank" rel="noopener noreferrer">
          View on {NETWORK_LABEL[link.network as Network] ?? link.network} <ExternalIcon size={15} />
        </a>
      </div>
    );
  }
  if (actions.retry) {
    return (
      <div className="st-queue-actions st-queue-foot">
        <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={onOpen} disabled={busy !== null}>
          Details
        </button>
        <button type="button" className="st-btn st-btn-sm" onClick={c.retry} disabled={off} data-busy={busy === "retry"}>
          Retry
        </button>
      </div>
    );
  }
  if (actions.publishNow || actions.schedule) {
    return (
      <div className="st-queue-actions st-queue-foot">
        {actions.schedule && (
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={c.askSchedule} disabled={off} data-busy={busy === "schedule"}>
            {actions.unschedule ? "Move time" : "Schedule"}
          </button>
        )}
        {actions.publishNow && (
          <button type="button" className="st-btn st-btn-sm" onClick={c.askPublish} disabled={off} data-busy={busy === "publish"}>
            {actions.unschedule ? "Publish now" : "Publish"}
          </button>
        )}
      </div>
    );
  }
  return null;
}
