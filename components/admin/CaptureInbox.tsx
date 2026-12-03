"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { LIMITS } from "@/convex/lib/taxonomy";
import { useCaptures, type Capture } from "@/lib/captureBridge";
import { matchListing, siteHost } from "@/lib/captureMatch";
import { showAlert, showError } from "./Alerts";
import { useMediaUpload } from "./MediaUpload";
import { Select } from "./Select";

type Row = FunctionReturnType<typeof api.listings.adminDirectory>[number];
type Bridge = ReturnType<typeof useCaptures>;
type Slot = "cover" | "gallery";

function when(ms: number) {
  return new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** How to load the extension, when this browser doesn't have it. */
function InstallSteps() {
  return (
    <section className="admin-panel grid gap-3" aria-labelledby="capture-install">
      <p id="capture-install" className="admin-eyebrow">
        Shemoqmedi Capture is not on in this browser
      </p>
      <ol className="grid list-decimal gap-1 pl-5 text-sm leading-relaxed">
        <li>
          In Chrome open <code>chrome://extensions</code> and turn on <strong>Developer mode</strong> (top right).
        </li>
        <li>
          Press <strong>Load unpacked</strong> and pick the folder <code>Desktop\shemoqmedi-capture</code>.
        </li>
        <li>Pin the crow to the toolbar, then reload this page.</li>
      </ol>
    </section>
  );
}

function CaptureCard({
  capture,
  canAdd,
  canCover,
  busy,
  onSend,
  onRemove,
}: {
  capture: Capture;
  canAdd: boolean;
  canCover: boolean;
  busy: string | null;
  onSend: (slot: Slot) => void;
  onRemove: () => void;
}) {
  const c = capture;
  const mine = busy?.startsWith(`${c.id}:`) ? busy.slice(c.id.length + 1) : null;
  return (
    <li className={`grid content-start gap-2 ${c.sent ? "opacity-60" : ""}`}>
      <a
        href={c.url}
        target="_blank"
        rel="noopener noreferrer"
        className="relative block overflow-hidden rounded-xl border border-[var(--line)]"
        style={{ aspectRatio: "16 / 10" }}
        title={c.url}
      >
        {/* A data URL from the extension: next/image has nothing to optimise. */}
        <img src={c.thumb} alt={`${c.host} captured at ${c.preset}`} className="absolute inset-0 size-full object-cover object-top" />
        {c.mode === "full" && (
          <span className="absolute top-1.5 left-1.5 rounded-full bg-white px-2 py-0.5 text-[10px]">Full page</span>
        )}
      </a>
      <p className="text-xs text-black/55">
        {c.preset} {c.size} · {c.width}×{c.height} · {when(c.createdAt)}
        {c.cut ? " · stopped at the height limit" : ""}
      </p>
      {c.sent ? (
        <p className="text-xs font-medium">
          Uploaded to {c.sent.title} as {c.sent.slot === "cover" ? "the cover" : "a screenshot"}.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <button type="button" className="admin-text-link min-h-0" disabled={!canAdd || busy !== null} onClick={() => onSend("gallery")}>
            {mine === "gallery" ? "Uploading…" : "Add as screenshot"}
          </button>
          <button type="button" className="admin-text-link min-h-0" disabled={!canCover || busy !== null} onClick={() => onSend("cover")}>
            {mine === "cover" ? "Uploading…" : "Make cover"}
          </button>
          <button type="button" className="admin-text-link min-h-0" disabled={busy !== null} onClick={onRemove}>
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

/** Captures from one site, the listing they go to, and the upload buttons. */
function SiteGroup({ host, captures, rows, bridge }: { host: string; captures: Capture[]; rows: Row[]; bridge: Bridge }) {
  const labelId = useId();
  const upload = useMediaUpload();
  const replace = useMutation(api.listings.replaceMedia);
  const addGallery = useMutation(api.listings.addGalleryImage);

  const matched = useMemo(() => matchListing(captures[0].url, rows), [captures, rows]);
  const [picked, setPicked] = useState<string | null>(null);
  const listingId = (picked ?? matched?.id ?? null) as Id<"listings"> | null;
  const listing = useQuery(api.listings.reviewDetail, listingId ? { id: listingId } : "skip");
  const [busy, setBusy] = useState<string | null>(null);

  const options = useMemo(
    () =>
      [...rows]
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((r) => ({ value: r.id, label: `${r.title} · ${siteHost(r.url)}` })),
    [rows],
  );
  const room = listing ? LIMITS.gallery - listing.gallery.length : 0;
  const waiting = captures.filter((c) => !c.sent).length;

  async function send(c: Capture, slot: Slot) {
    if (!listing || busy) return;
    if (slot === "cover" && listing.coverUrl && !confirm(`Replace the cover of ${listing.title}? The current cover file is deleted.`)) return;
    setBusy(`${c.id}:${slot}`);
    try {
      const file = await bridge.file(c);
      // Screenshot 1 is the cover, so extras are numbered from 2.
      const label = slot === "cover" ? "cover" : `screenshot-${listing.gallery.length + 2}`;
      const storageId = await upload(file, { site: listing.slug, label });
      if (slot === "cover") await replace({ id: listing.id, kind: "cover", storageId });
      else await addGallery({ id: listing.id, storageId });
      await bridge.markSent(c, { listingId: listing.id, title: listing.title, slot });
      showAlert(slot === "cover" ? `New cover on ${listing.title}.` : `Screenshot added to ${listing.title}.`, "success");
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: Capture) {
    try {
      await bridge.remove([c.id]);
    } catch (err) {
      showError(err);
    }
  }

  return (
    <section className="admin-panel grid gap-6" aria-labelledby={`${labelId}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="admin-eyebrow">
            {host || "Unknown site"} · {waiting ? `${waiting} waiting` : "all uploaded"}
          </p>
          <h2 id={`${labelId}-title`} className="mt-1 text-xl font-medium tracking-[-0.02em]">
            {listing ? listing.title : matched ? matched.title : "No listing on this site yet"}
          </h2>
        </div>
        {listingId && (
          <Link href={`/review/${listingId}`} className="admin-text-link">
            Open the listing <span aria-hidden="true">↗</span>
          </Link>
        )}
      </div>

      <div className="grid max-w-xl gap-2">
        <span id={`${labelId}-pick`} className="admin-eyebrow">
          Upload to
        </span>
        <Select
          value={listingId ?? ""}
          onChange={(v) => setPicked(v)}
          options={options}
          placeholder={matched ? "Choose a listing" : "No match: choose a listing"}
          labelledBy={`${labelId}-pick`}
        />
        {listing && (
          <p className="text-xs text-black/55">
            {listing.coverUrl ? "Has a cover" : "No cover yet"} · {listing.gallery.length}/{LIMITS.gallery} more screenshots
            {room <= 0 ? ". The gallery is full: remove one on the listing first, or make this the cover." : "."}
          </p>
        )}
        {!matched && !listingId && (
          <p className="text-xs text-black/55">
            No listing has this address. <Link href="/listings/new" className="admin-text-link">Add the site</Link> first, or
            choose the listing above.
          </p>
        )}
      </div>

      <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {captures.map((c) => (
          <CaptureCard
            key={c.id}
            capture={c}
            canAdd={!!listing && room > 0}
            canCover={!!listing}
            busy={busy}
            onSend={(slot) => send(c, slot)}
            onRemove={() => remove(c)}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Captures inbox: the screenshots taken with the Shemoqmedi Capture
 * extension in this browser, grouped by site and matched to their listing.
 * Uploading goes through the same path as the Media panel (WebP on ImageKit).
 */
export function CaptureInbox({ focusHost }: { focusHost?: string }) {
  const bridge = useCaptures();
  const rows = useQuery(api.listings.adminDirectory, {});

  const groups = useMemo(() => {
    const byHost = new Map<string, Capture[]>();
    for (const c of bridge.captures) {
      const list = byHost.get(c.host) ?? [];
      list.push(c);
      byHost.set(c.host, list);
    }
    const focus = focusHost ? siteHost(focusHost) : "";
    return [...byHost.entries()]
      .map(([host, list]) => ({ host, list: [...list].sort((a, b) => Number(!!a.sent) - Number(!!b.sent) || b.createdAt - a.createdAt) }))
      .sort((a, b) => Number(b.host === focus) - Number(a.host === focus) || Math.max(...b.list.map((c) => c.createdAt)) - Math.max(...a.list.map((c) => c.createdAt)));
  }, [bridge.captures, focusHost]);

  const sentCount = bridge.captures.filter((c) => c.sent).length;

  return (
    <>
      <div className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">Captures</p>
          <h1>Captures.</h1>
          <p>
            Screenshots from the Shemoqmedi Capture extension in this browser. Each site is matched to its listing by
            address; add a capture as a screenshot or make it the cover. Uploads are saved as WebP, 2560 px wide, like
            the Media panel.
          </p>
        </div>
        {sentCount > 0 && (
          <button
            type="button"
            className="admin-button admin-button-secondary"
            onClick={() => bridge.clearSent().catch(showError)}
          >
            Clear {sentCount} uploaded
          </button>
        )}
      </div>

      {bridge.status === "checking" && <p className="text-sm text-black/55">Looking for the extension…</p>}
      {bridge.status === "missing" && <InstallSteps />}
      {bridge.status === "ready" && groups.length === 0 && (
        <section className="admin-panel">
          <p className="text-sm text-black/55">
            No captures yet. Open a website in Chrome, click the crow in the toolbar, pick a size and press Capture
            view (Alt+Shift+S).
          </p>
        </section>
      )}
      {bridge.status === "ready" && rows === undefined && groups.length > 0 && (
        <p className="text-sm text-black/55">Loading listings…</p>
      )}
      {bridge.status === "ready" && rows && (
        <div className="grid gap-8">
          {groups.map((g) => (
            <SiteGroup key={g.host} host={g.host} captures={g.list} rows={rows} bridge={bridge} />
          ))}
        </div>
      )}
    </>
  );
}
