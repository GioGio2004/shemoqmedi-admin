"use client";

import { useId, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CheckIcon, SearchIcon } from "../icons";
import { ikUrl } from "../media";
import { Skel } from "../ui";

/** The site's cover, flush on the row's left edge. */
function Thumb({ url }: { url: string | null }) {
  return (
    <span className="st-create-thumb" aria-hidden="true">
      {url && <img src={ikUrl(url, 240)} alt="" width={80} height={60} decoding="async" />}
    </span>
  );
}

/**
 * The site a post is about: the chosen one as a row with "Change" and "No
 * site", else a search over every live listing. A post can also be about no
 * site at all (an announcement, a photo): the picker is optional.
 */
export function SitePicker({ value, onPick }: { value: Id<"listings"> | null; onPick: (id: Id<"listings"> | null) => void }) {
  const listings = useQuery(api.admin.featuredOptions, {});
  const [search, setSearch] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const id = useId();
  const chosen = listings?.find((l) => l.id === value);

  if (listings === undefined) {
    return (
      <div className="st-create-picks" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skel key={i} style={{ height: 60, borderRadius: 16 }} />
        ))}
      </div>
    );
  }
  if (chosen && !browsing) {
    return (
      <div className="st-create-pick" data-chosen="true" role="group" aria-label="Chosen site">
        <Thumb url={chosen.coverUrl} />
        <span className="st-list-main">
          <span className="st-list-title">{chosen.title}</span>
          <span className="st-list-meta">{chosen.creditName}</span>
        </span>
        <button type="button" className="st-btn st-btn-quiet st-btn-sm" onClick={() => setBrowsing(true)}>
          Change
        </button>
        <button type="button" className="st-btn st-btn-quiet st-btn-sm" onClick={() => onPick(null)}>
          No site
        </button>
      </div>
    );
  }
  const q = search.trim().toLowerCase();
  const matches = listings.filter((l) => !q || `${l.title} ${l.creditName} ${l.slug}`.toLowerCase().includes(q)).slice(0, q ? 8 : 5);
  return (
    <div className="st-stack">
      <div className="st-search">
        <SearchIcon size={18} />
        <input id={id} className="st-input" type="search" inputMode="search" placeholder="Search live sites" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search live sites" />
      </div>
      <div className="st-create-picks">
        {matches.map((l) => (
          <button
            key={l.id}
            type="button"
            className="st-create-pick lq"
            aria-pressed={l.id === value}
            onClick={() => {
              onPick(l.id);
              setBrowsing(false);
              setSearch("");
            }}
          >
            <Thumb url={l.coverUrl} />
            <span className="st-list-main">
              <span className="st-list-title">{l.title}</span>
              <span className="st-list-meta">
                {l.creditName}
                {l.awards.length > 0 ? ` · ${l.awards.join(", ")}` : ""}
              </span>
            </span>
            {l.id === value && (
              <span className="st-create-check" aria-hidden="true">
                <CheckIcon size={14} />
              </span>
            )}
          </button>
        ))}
        {matches.length === 0 && <p className="st-note">No live site matches “{search}”.</p>}
      </div>
      {browsing && (
        <button type="button" className="st-btn st-btn-quiet st-btn-sm st-create-start" onClick={() => setBrowsing(false)}>
          Keep {chosen?.title ?? "the current site"}
        </button>
      )}
      {!value && <p className="st-note">Optional: a post without a site is fine (an announcement, a photo, a video).</p>}
    </div>
  );
}
