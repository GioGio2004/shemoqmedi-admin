"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { REVIEW_STATUSES, shortUrl, type ListingStatus } from "./format";
import { STATUS_LABEL, StatusBadge } from "./ReviewQueue";

const PAGE = 40;

/** Lower case without accents, so "burocratik" finds "Bürocratik". */
function fold(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** A small ImageKit thumbnail instead of the full screenshot (other hosts as they are). */
function thumb(url: string | null) {
  if (!url) return null;
  return url.includes("ik.imagekit.io") ? `${url}${url.includes("?") ? "&" : "?"}tr=w-320,q-70` : url;
}

/**
 * Control room search: every website in any status, by name, studio or
 * address. A result opens the site's edit page (/review/<id>).
 */
export function ListingSearch() {
  const rows = useQuery(api.listings.adminDirectory, {});
  const [text, setText] = useState("");
  const [status, setStatus] = useState<ListingStatus | "all">("all");
  const [limit, setLimit] = useState(PAGE);

  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of rows ?? []) c.set(r.status, (c.get(r.status) ?? 0) + 1);
    return c;
  }, [rows]);

  const found = useMemo(() => {
    const words = fold(text).split(/\s+/).filter(Boolean);
    return (rows ?? []).filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (!words.length) return true;
      const hay = fold(`${r.title} ${r.creditName} ${r.slug} ${r.url}`);
      return words.every((w) => hay.includes(w));
    });
  }, [rows, text, status]);

  return (
    <section className="admin-panel mb-10 grid gap-5" aria-labelledby="all-sites-heading">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="admin-eyebrow">All websites{rows ? ` · ${rows.length}` : ""}</p>
          <h2 id="all-sites-heading" className="mt-1 text-xl font-medium tracking-[-0.02em]">
            Find a site and edit it
          </h2>
        </div>
        <Link href="/listings/new" className="admin-text-link">
          Add a site <span aria-hidden="true">+</span>
        </Link>
      </div>

      <div className="grid gap-3">
        <label htmlFor="site-search" className="sr-only">
          Search websites by name, studio or address
        </label>
        <input
          id="site-search"
          type="search"
          className="admin-input"
          placeholder="Search by name, studio or address"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setLimit(PAGE);
          }}
          autoComplete="off"
        />
        <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
          {(["all", ...REVIEW_STATUSES] as const).map((s) => {
            const n = s === "all" ? (rows?.length ?? 0) : (counts.get(s) ?? 0);
            if (s !== "all" && n === 0) return null;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => {
                  setStatus(s);
                  setLimit(PAGE);
                }}
                className="admin-status min-h-0"
                data-status={status === s ? "in_voting" : undefined}
              >
                {s === "all" ? "All" : STATUS_LABEL[s]} · {n}
              </button>
            );
          })}
        </div>
      </div>

      {rows === undefined ? (
        <p className="text-sm opacity-60">Loading the websites…</p>
      ) : found.length === 0 ? (
        <p className="text-sm opacity-60">{text ? `No site matches “${text}”.` : "No sites here yet."}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {found.slice(0, limit).map((r) => {
              const src = thumb(r.coverUrl);
              return (
                <li key={r.id}>
                  <Link
                    href={`/review/${r.id}`}
                    className="flex items-center gap-4 rounded-2xl border border-[var(--line)] p-2 pr-4 hover:border-[var(--foreground)]"
                  >
                    <span className="relative block aspect-video w-28 shrink-0 overflow-hidden rounded-xl border border-[var(--line)]">
                      {src && <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover object-top" />}
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-sm font-medium">{r.title}</span>
                      <span className="truncate text-xs opacity-60">
                        {r.creditName} · {shortUrl(r.url)}
                      </span>
                    </span>
                    <span className="hidden sm:inline-flex">
                      <StatusBadge status={r.status} />
                    </span>
                    <span className="admin-arrow" aria-hidden="true">
                      →
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {found.length > limit && (
            <button type="button" className="admin-text-link justify-self-start" onClick={() => setLimit((l) => l + PAGE)}>
              Show more ({found.length - limit} left)
            </button>
          )}
        </>
      )}
    </section>
  );
}
