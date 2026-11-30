"use client";

// The safety check of a submitted or listed website (convex/safety.ts):
// blocklists, domain age, the page read as text, and a screenshot Google
// rendered, so nobody has to open an unknown link to see what it is.

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { showAlert, showError } from "./Alerts";
import { shortUrl } from "./format";

type Verdict = "clear" | "caution" | "danger";

const LABEL: Record<Verdict, string> = {
  clear: "No red flags",
  caution: "Check first",
  danger: "Danger · don't open",
};
const LEVEL: Record<"danger" | "caution" | "info", string> = { danger: "Danger", caution: "Check", info: "Note" };
const LIST: Record<"blocked" | "clear" | "unknown", string> = {
  blocked: "Blocks it",
  clear: "Not listed",
  unknown: "Didn't answer",
};

const ago = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function useSafety(url: string) {
  return useQuery(api.safety.forUrl, { url });
}

type Check = NonNullable<ReturnType<typeof useSafety>>;

function Badge({ check }: { check: Check | null }) {
  if (!check) return <span className="admin-status" data-safety="error">Not checked</span>;
  if (check.status === "running") {
    return (
      <span className="admin-status" data-safety="running" role="status">
        Checking…
      </span>
    );
  }
  if (check.status === "error" || !check.verdict) {
    return <span className="admin-status" data-safety="error">Check failed</span>;
  }
  return (
    <span className="admin-status" data-safety={check.verdict}>
      {check.verdict !== "clear" && <span className="admin-status-dot" aria-hidden="true" />}
      {LABEL[check.verdict]}
    </span>
  );
}

/** The submitted site's address: a link, or plain text while the check says it's dangerous. */
export function SafeSiteLink({ url }: { url: string }) {
  const check = useSafety(url);
  if (check?.verdict === "danger") {
    return (
      <span title="Flagged by the safety check. Not linked so nobody opens it by accident.">
        {shortUrl(url)} <span className="opacity-60">(not linked: flagged)</span>
      </span>
    );
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="admin-text-link">
      {shortUrl(url)}
    </a>
  );
}

function Details({ check }: { check: Check }) {
  const notes = check.reasons;
  return (
    <div className="grid gap-4">
      {notes.length > 0 ? (
        <ul className="grid gap-2 text-sm">
          {notes.map((r) => (
            <li key={r.text} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-2">
              <span className="admin-eyebrow pt-0.5">{LEVEL[r.level]}</span>
              <span className={r.level === "info" ? "opacity-70" : r.level === "danger" ? "font-semibold" : ""}>{r.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        check.status === "done" && <p className="text-sm">None of the checks found anything.</p>
      )}

      {check.status === "done" && (
        <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt className="opacity-60">Domain registered</dt>
          <dd>{check.registeredAt ? date(check.registeredAt) : "Unknown (not published for this domain)"}</dd>
          <dt className="opacity-60">Cloudflare malware filter</dt>
          <dd>{check.lists ? LIST[check.lists.cloudflare] : "—"}</dd>
          <dt className="opacity-60">Quad9 threat blocklist</dt>
          <dd>{check.lists ? LIST[check.lists.quad9] : "—"}</dd>
          {check.pageTitle && (
            <>
              <dt className="opacity-60">Page title</dt>
              <dd className="break-words">{check.pageTitle}</dd>
            </>
          )}
          {check.finalUrl && (
            <>
              <dt className="opacity-60">Ends up at</dt>
              <dd className="admin-mono break-all text-xs leading-5">{check.finalUrl}</dd>
            </>
          )}
          <dt className="opacity-60">Loads files from</dt>
          <dd className="admin-mono break-words text-xs leading-5">
            {check.hosts.length ? check.hosts.join(", ") : "Only its own domain"}
          </dd>
        </dl>
      )}

      {check.screenshot && (
        <figure className="grid gap-2">
          <img
            src={check.screenshot}
            alt={`The page as Google rendered it${check.pageTitle ? `: ${check.pageTitle}` : ""}`}
            className="w-full rounded-xl border border-black/10"
          />
          <figcaption className="text-xs opacity-60">
            Rendered on Google&apos;s servers, so you can see the page without opening it.
          </figcaption>
        </figure>
      )}

      {check.status === "error" && check.error && (
        <p role="alert" className="text-sm font-medium">
          {check.error}
        </p>
      )}
      <p className="text-xs opacity-60">
        “No red flags” means none of these checks found anything, not a guarantee. Never download files, paste commands,
        allow notifications or sign in on a submitted site.
      </p>
    </div>
  );
}

/**
 * The safety check of one website. `compact` for the submissions list (one
 * line, details on demand); otherwise a full panel for the review page.
 */
export function SafetyCheck({ url, compact = false }: { url: string; compact?: boolean }) {
  const check = useSafety(url);
  const request = useMutation(api.safety.request);
  const [open, setOpen] = useState(!compact);
  const [busy, setBusy] = useState(false);
  const running = check?.status === "running";

  async function again() {
    if (busy || running) return;
    setBusy(true);
    try {
      await request({ url });
      showAlert("Safety check started. It takes about a minute.", "success");
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  const headline =
    check?.status === "done"
      ? (check.reasons.find((r) => r.level !== "info")?.text ?? "Blocklists clear, nothing suspicious in the page.")
      : check?.status === "running"
        ? "Blocklists, domain age, the page as text and a screenshot. About a minute."
        : check === null
          ? "Not checked yet."
          : null;

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {compact && check && check.status !== "running" && (
        <button type="button" className="admin-text-link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide details" : "Details"}
        </button>
      )}
      <button
        type="button"
        className={compact ? "admin-text-link" : "admin-button"}
        onClick={() => void again()}
        disabled={busy || running}
      >
        {running ? "Checking…" : check ? "Check again" : "Run safety check"}
      </button>
    </div>
  );

  if (compact) {
    return (
      <div className="grid gap-3 rounded-2xl border border-black/10 p-3" aria-label="Safety check">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {check === undefined ? <span className="admin-eyebrow">Loading…</span> : <Badge check={check} />}
            {headline && <span className="min-w-0 text-xs opacity-70">{headline}</span>}
            {check?.finishedAt && !running && <span className="text-xs opacity-50">· {ago(check.finishedAt)}</span>}
          </div>
          {actions}
        </div>
        {open && check && check.status !== "running" && <Details check={check} />}
      </div>
    );
  }

  return (
    <section className="admin-panel grid gap-5" aria-labelledby="safety-heading">
      <div className="flex items-baseline justify-between gap-3">
        <p id="safety-heading" className="admin-eyebrow">
          Safety check
        </p>
        {check?.finishedAt && !running && <span className="admin-eyebrow">{ago(check.finishedAt)}</span>}
      </div>
      {check === undefined ? (
        <p className="admin-eyebrow">Loading…</p>
      ) : (
        <>
          <div className="grid gap-2">
            <div>
              <Badge check={check} />
            </div>
            {headline && check?.status !== "done" && <p className="text-sm opacity-70">{headline}</p>}
          </div>
          {check && check.status !== "running" && open && <Details check={check} />}
        </>
      )}
      {actions}
    </section>
  );
}
