"use client";

import { showError } from "./Alerts";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  AWARDS,
  CATEGORIES,
  CREATOR_TIERS,
  DAY_MS,
  LIMITS,
  PILLARS,
  REGIONS,
  TECHNOLOGIES,
  VOTING_DAYS,
  type AwardSlug,
  type CategorySlug,
  type CreatorTier,
  type PillarKey,
  type RegionSlug,
  type TechnologyName,
} from "@/convex/lib/taxonomy";
import { MediaPicker, VideoQualityPicker, useMediaUpload, useVideoQuality } from "./MediaUpload";
import { PhotoStudio, type Photo } from "./PhotoStudio";
import { VideoMockupStudio, useFinishedVideoUpload, type MockupSettings } from "./MockupStudio";
import type { SceneVideo } from "@/lib/mockup/video";
import { score } from "./format";
import { OwnerSearch, type OwnerRef } from "./OwnerPicker";
import { Select } from "./Select";

type CreateStatus = "pending" | "in_voting" | "awarded" | "archived";
type Phase = "idle" | "uploading" | "saving";
type Pillars = Record<PillarKey, number>;

const STATUS_OPTIONS: { value: CreateStatus; label: string; note: string }[] = [
  { value: "pending", label: "Review queue (pending)", note: "Hidden from the site until you approve it." },
  { value: "in_voting", label: "Live voting", note: "Public now in this week's batch; the jury scores it until the end date." },
  { value: "awarded", label: "Awarded", note: "Voting closed, with awards you give now (logged with your reason)." },
  { value: "archived", label: "Closed (archived)", note: "Voting closed, no award." },
];

/** ms timestamp -> value for <input type="datetime-local"> in the browser's time zone. */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> value (local time) -> ms timestamp, or null. */
function fromLocalInput(value: string): number | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const ms = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  return Number.isFinite(ms) ? ms : null;
}

const EMPTY_PILLARS: Record<PillarKey, string> = { design: "", usability: "", creativity: "", content: "" };

type MediaState = { file: File | null; error: string | null };
const NO_MEDIA: MediaState = { file: null, error: null };

export function ListingCreateForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const createListing = useMutation(api.admin.createListing);
  const jurors = useQuery(api.jury.options, {});
  const uploadFile = useMediaUpload();
  const [videoQuality, setVideoQuality] = useVideoQuality();
  // Files already uploaded in this session, so a retry after a failed save
  // does not upload the same screenshot twice.
  const uploaded = useRef(new Map<File, Id<"media">>());
  const linkMockup = useMutation(api.listings.linkMockup);
  // Screenshots (Add photos panel): the first is the cover; each may carry a mockup.
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photosOpen, setPhotosOpen] = useState(false);
  /** Uploads a screenshot; with a mockup, uploads both and returns the mockup (it remembers its original). */
  async function place(photo: Photo, label: string) {
    const original = await upload(photo.file, label);
    if (!photo.mockup) return original;
    const composite = await upload(photo.mockup.file, `${label}-mockup`);
    await linkMockup({ composite, original, mockup: photo.mockup.settings });
    return composite;
  }
  async function upload(file: File, label: string) {
    const known = uploaded.current.get(file);
    if (known) return known;
    // Folder + file names come from the site title (the slug is derived from it).
    // The main category goes into the file name (<site>-<category>-<label>-shemoqmedi-space).
    const id = await uploadFile(file, { site: title, label, category: categories[0] }, setProgress, videoQuality);
    uploaded.current.set(file, id);
    return id;
  }

  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [tagline, setTagline] = useState("");
  const [juryNote, setJuryNote] = useState("");
  const [writeup, setWriteup] = useState("");
  const [categories, setCategories] = useState<CategorySlug[]>([]);
  const [technologies, setTechnologies] = useState<TechnologyName[]>([]);
  const [creditName, setCreditName] = useState("");
  const [creditUrl, setCreditUrl] = useState("");
  const [tier, setTier] = useState<CreatorTier>("solo");
  const [region, setRegion] = useState<RegionSlug>("georgia");
  const [isClaimed, setIsClaimed] = useState(false);
  // The account that owns the site, if they already have one: claimed from the start.
  const [owner, setOwner] = useState<OwnerRef | null>(null);
  const [isStartup, setIsStartup] = useState(false);
  // /listings/new?juror=<id> (from the Jury page) pre-picks the juror to bundle with.
  const [jurorId, setJurorId] = useState(() => searchParams.get("juror") ?? "");

  // /listings/new?brief=<id> (from the agent desk): an approved new-site draft
  // fills the copy; Giorgi adds the screenshots and video.
  const briefParam = searchParams.get("brief");
  const fromBrief = useQuery(api.editorial.draftForNewListing, briefParam ? { briefId: briefParam } : "skip");
  // Filled once per brief, while rendering (React's "adjust state on a prop change" pattern).
  const [prefilledFrom, setPrefilledFrom] = useState<string | null>(null);
  if (fromBrief && prefilledFrom !== fromBrief.id) {
    setPrefilledFrom(fromBrief.id);
    const d = fromBrief.draft;
    setUrl(fromBrief.url);
    if (d.title) setTitle(d.title);
    if (d.tagline) setTagline(d.tagline);
    if (d.writeup) setWriteup(d.writeup);
    if (d.categories) setCategories(d.categories as CategorySlug[]);
    if (d.technologies) setTechnologies(d.technologies as TechnologyName[]);
    if (d.creditName) setCreditName(d.creditName);
    if (d.creditUrl) setCreditUrl(d.creditUrl);
    if (d.creatorTier) setTier(d.creatorTier);
    if (d.region) setRegion(d.region);
  }

  // /listings/new?quick=<id> (from Review → Quick submissions): a confirmed
  // 30-second submission fills the name and link; its account becomes the submitter.
  const quickParam = searchParams.get("quick");
  const fromQuick = useQuery(api.quickSubmit.forListing, quickParam ? { id: quickParam } : "skip");
  if (fromQuick && prefilledFrom !== fromQuick.id) {
    setPrefilledFrom(fromQuick.id);
    setTitle(fromQuick.name);
    setUrl(fromQuick.url);
  }

  const [video, setVideo] = useState<MediaState>(NO_MEDIA);
  // The preview video put in a scene (made here, uploaded with its original at "Create listing").
  const [videoMockup, setVideoMockup] = useState<{ file: File; video: SceneVideo; settings: MockupSettings } | null>(null);
  // The scene tool is open on a local URL of the picked video (revoked when it closes).
  const [videoStudio, setVideoStudio] = useState<string | null>(null);
  const uploadFinished = useFinishedVideoUpload();
  function closeVideoStudio() {
    if (videoStudio) URL.revokeObjectURL(videoStudio);
    setVideoStudio(null);
  }

  const [status, setStatus] = useState<CreateStatus>("pending");
  const [votingEnds, setVotingEnds] = useState(() => toLocalInput(Date.now() + VOTING_DAYS * DAY_MS));
  const [votingEnded, setVotingEnded] = useState(() => toLocalInput(Date.now()));
  const [awards, setAwards] = useState<AwardSlug[]>([]);
  const [awardReason, setAwardReason] = useState("");

  const [withScores, setWithScores] = useState(false);
  const [pillarDraft, setPillarDraft] = useState(EMPTY_PILLARS);

  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<number | null>(null); // video compression, 0–1
  const [error, setError] = useState<string | null>(null);
  const busy = phase !== "idle";
  // Synchronous guard: two submits in the same tick both see busy === false.
  const submitting = useRef(false);

  const parsedPillars = PILLARS.map((p) => ({ key: p.key, raw: pillarDraft[p.key], value: Number(pillarDraft[p.key]) }));
  const pillarsValid = parsedPillars.every(
    (p) => p.raw.trim() !== "" && Number.isFinite(p.value) && p.value >= 1 && p.value <= 10,
  );
  const pillarAverage = pillarsValid ? parsedPillars.reduce((sum, p) => sum + p.value, 0) / PILLARS.length : null;

  function toggleTech(name: TechnologyName) {
    setTechnologies((list) =>
      list.includes(name) ? list.filter((t) => t !== name) : list.length >= LIMITS.technologies ? list : [...list, name],
    );
  }

  function toggleCategory(slug: CategorySlug) {
    setCategories((list) =>
      list.includes(slug) ? list.filter((c) => c !== slug) : list.length >= LIMITS.categories ? list : [...list, slug],
    );
  }

  function toggleAward(slug: AwardSlug) {
    setAwards((list) => (list.includes(slug) ? list.filter((a) => a !== slug) : [...list, slug]));
  }

  /** Returns an error message, or null when the form can be submitted. */
  function validate(): string | null {
    if (!title.trim()) return "Add the site title.";
    if (!url.trim()) return "Add the live URL.";
    if (categories.length === 0) return "Choose at least one category.";
    if (!creditName.trim()) return "Add who made the site.";
    if (!photos.length) return "Add at least one screenshot (the first is the cover).";
    if (jurorId && jurors && !jurors.some((j) => j.id === jurorId)) {
      return "That juror no longer exists. Pick another one or None.";
    }
    const fileError = video.error;
    if (fileError) return fileError;
    if (status === "in_voting") {
      const ends = fromLocalInput(votingEnds);
      if (ends === null) return "Set when voting ends.";
      if (ends <= Date.now()) return "The voting end date must be in the future.";
    }
    if (status === "awarded" && awards.length === 0) return "Pick at least one award for an awarded site.";
    if (status === "awarded" && !awardReason.trim()) return "Say why these awards are given (it goes in the award log).";
    if ((status === "awarded" || status === "archived") && votingEnded.trim()) {
      const ended = fromLocalInput(votingEnded);
      if (ended === null) return "The voting ended date is not valid.";
      if (ended > Date.now()) return "The voting ended date cannot be in the future.";
    }
    if (withScores && !pillarsValid) return "Each jury score must be between 1.0 and 10.0.";
    return null;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || submitting.current) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    submitting.current = true;

    try {
      setPhase("uploading");
      setProgress(null);
      const coverId = await place(photos[0], "cover");
      const galleryIds: Id<"media">[] = [];
      for (const [i, photo] of photos.slice(1).entries()) galleryIds.push(await place(photo, `screenshot-${i + 2}`));
      let videoId: Id<"media"> | undefined;
      if (video.file) videoId = await upload(video.file, "preview");
      // The video in a scene goes up as it was made (already small enough), linked to its original.
      if (videoId && videoMockup && videoMockup.file === video.file) {
        const composite = await uploadFinished(videoMockup.video, { site: title, label: "preview-mockup" });
        await linkMockup({ composite, original: videoId, mockup: videoMockup.settings });
        videoId = composite;
      }

      let votingEndsAt: number | undefined;
      if (status === "in_voting") votingEndsAt = fromLocalInput(votingEnds) ?? undefined;
      else if (status === "awarded" || status === "archived") votingEndsAt = fromLocalInput(votingEnded) ?? undefined;

      const editorialScores = withScores
        ? (Object.fromEntries(parsedPillars.map((p) => [p.key, p.value])) as Pillars)
        : undefined;

      setPhase("saving");
      const { id } = await createListing({
        title: title.trim(),
        tagline: tagline.trim(),
        juryNote: juryNote.trim() || undefined,
        writeup: writeup.trim() || undefined,
        url: url.trim(),
        categories,
        technologies,
        region,
        creatorTier: tier,
        creditName: creditName.trim(),
        creditUrl: creditUrl.trim() || undefined,
        coverId,
        galleryIds: galleryIds.length ? galleryIds : undefined,
        videoId,
        status,
        votingEndsAt,
        editorialScores,
        awards: status === "awarded" ? awards : undefined,
        awardReason: status === "awarded" ? awardReason.trim() : undefined,
        isClaimed: isClaimed || owner !== null,
        ownerId: owner?.id,
        isStartup,
        jurorId: jurorId ? (jurorId as Id<"jurors">) : undefined,
        briefId: fromBrief?.id,
        quickId: fromQuick?.id,
      });
      router.push(`/review/${id}`);
    } catch (err) {
      showError(err);
      setPhase("idle");
      submitting.current = false;
    }
  }

  return (
    <>
      <div className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">Add a site</p>
          <h1>New listing.</h1>
          <p>
            {fromQuick
              ? fromQuick.owner
                ? `From a submission by ${fromQuick.owner.name} (${fromQuick.owner.email}, signed in): they become its submitter and get the emails. Add the screenshots and details, then create it.`
                : `From a guest submission (${fromQuick.email}, no account yet): the voting and results emails go to that address. Check the site is real and theirs, add the screenshots and details, then create it.`
              : fromBrief
              ? "Filled in from the agent's approved draft. Add the screenshots and video, check the details, then create it."
              : "List a site by hand with your own screenshots, in any state of the lifecycle."}
          </p>
        </div>
        <Link href="/review" className="admin-button admin-button-secondary">
          Back to review
        </Link>
      </div>

      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={busy} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start">
          <legend className="sr-only">New listing</legend>

          {/* Left: fields, lifecycle, scores */}
          <div className="grid min-w-0 gap-6">
            <section className="admin-panel grid gap-6" aria-labelledby="site-heading">
              <p id="site-heading" className="admin-eyebrow">The site</p>

              <label className="grid gap-2">
                <span className="admin-eyebrow">Site title</span>
                <input
                  required
                  maxLength={LIMITS.title}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="admin-input"
                  placeholder="e.g. Studio Nord"
                />
              </label>

              <label className="grid gap-2">
                <span className="admin-eyebrow">Live URL</span>
                <input
                  required
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={LIMITS.url}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="admin-input"
                  placeholder="https://example.com"
                />
              </label>

              <div className="grid gap-2">
                <label htmlFor="tagline" className="admin-eyebrow">
                  Short description (optional)
                </label>
                <textarea
                  id="tagline"
                  rows={3}
                  maxLength={LIMITS.tagline}
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  className="admin-input resize-y"
                  placeholder="One line about the site."
                  aria-describedby="tagline-count"
                />
                <span id="tagline-count" className="admin-mono text-black/55">
                  {tagline.length}/{LIMITS.tagline}
                </span>
              </div>

              <div className="grid gap-2">
                <label htmlFor="jury-note" className="admin-eyebrow">
                  Jury note (optional)
                </label>
                <textarea
                  id="jury-note"
                  rows={4}
                  maxLength={LIMITS.juryNote}
                  value={juryNote}
                  onChange={(e) => setJuryNote(e.target.value)}
                  className="admin-input resize-y"
                  placeholder="A few sentences on what makes this site stand out. Shown on its page."
                  aria-describedby="jury-note-count"
                />
                <span id="jury-note-count" className="admin-mono text-black/55">
                  {juryNote.length}/{LIMITS.juryNote}
                </span>
              </div>

              <div className="grid gap-2">
                <label htmlFor="writeup" className="admin-eyebrow">
                  About this site (optional)
                </label>
                <textarea
                  id="writeup"
                  rows={8}
                  maxLength={LIMITS.writeup}
                  value={writeup}
                  onChange={(e) => setWriteup(e.target.value)}
                  className="admin-input resize-y"
                  placeholder="The editorial write-up: 120-250 words in 2-4 paragraphs, a blank line between them."
                  aria-describedby="writeup-count"
                />
                <span id="writeup-count" className="admin-mono text-black/55">
                  {writeup.length}/{LIMITS.writeup}
                </span>
              </div>

              <fieldset>
                <legend className="admin-eyebrow mb-3">
                  Categories {categories.length}/{LIMITS.categories}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {CATEGORIES.map((c) => {
                    const on = categories.includes(c.slug);
                    return (
                      <button
                        key={c.slug}
                        type="button"
                        className="admin-toggle"
                        aria-pressed={on}
                        disabled={!on && categories.length >= LIMITS.categories}
                        onClick={() => toggleCategory(c.slug)}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-black/55">The first one you pick is the main category.</p>
              </fieldset>

              <fieldset>
                <legend className="admin-eyebrow mb-3">
                  Technologies {technologies.length}/{LIMITS.technologies}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {TECHNOLOGIES.map((t) => {
                    const on = technologies.includes(t.name);
                    return (
                      <button
                        key={t.slug}
                        type="button"
                        className="admin-toggle admin-toggle-mono"
                        aria-pressed={on}
                        disabled={!on && technologies.length >= LIMITS.technologies}
                        onClick={() => toggleTech(t.name)}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </section>

            <section className="admin-panel grid gap-6" aria-labelledby="creator-heading">
              <p id="creator-heading" className="admin-eyebrow">The creator</p>

              <div className="grid gap-6 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="admin-eyebrow">Made by</span>
                  <input
                    required
                    maxLength={LIMITS.creditName}
                    value={creditName}
                    onChange={(e) => setCreditName(e.target.value)}
                    className="admin-input"
                    placeholder="Creator or studio name"
                  />
                </label>
                <label className="grid gap-2">
                  <span className="admin-eyebrow">Creator website (optional)</span>
                  <input
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={LIMITS.url}
                    value={creditUrl}
                    onChange={(e) => setCreditUrl(e.target.value)}
                    className="admin-input"
                    placeholder="https://studio.example"
                  />
                </label>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <fieldset>
                  <legend className="admin-eyebrow mb-3">Creator tier</legend>
                  <div className="flex flex-wrap gap-2">
                    {CREATOR_TIERS.map((t) => (
                      <button
                        key={t.slug}
                        type="button"
                        className="admin-toggle"
                        aria-pressed={tier === t.slug}
                        onClick={() => setTier(t.slug)}
                      >
                        {t.slug === "solo" ? "Solo" : "Agency"}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="admin-eyebrow mb-3">Region</legend>
                  <div className="flex flex-wrap gap-2">
                    {REGIONS.map((r) => (
                      <button
                        key={r.slug}
                        type="button"
                        className="admin-toggle"
                        aria-pressed={region === r.slug}
                        onClick={() => setRegion(r.slug)}
                      >
                        {r.name}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>

              <label className="admin-check">
                <input type="checkbox" checked={isStartup} onChange={(e) => setIsStartup(e.target.checked)} />
                <span>
                  Startup
                  <small>Shown in the Startups collection.</small>
                </span>
              </label>

              <div className="grid gap-3 md:max-w-xl">
                <span className="admin-eyebrow">Owner (optional)</span>
                {owner ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 px-3 py-2">
                    <span className="min-w-0 text-sm">
                      <span className="font-medium">{owner.name}</span>{" "}
                      <span className="text-black/55 [overflow-wrap:anywhere]">{owner.email}</span>
                    </span>
                    <button type="button" className="admin-button admin-button-secondary" onClick={() => setOwner(null)}>
                      Clear
                    </button>
                  </div>
                ) : (
                  <OwnerSearch onPick={setOwner} pickLabel="Pick" />
                )}
                <span className="text-xs text-black/55">
                  {owner
                    ? "The site is created claimed and owned by this account: no claim link, links followed."
                    : "If the owner already has an account, pick it: no claim link needed. Leave empty to send a claim link later."}
                </span>
              </div>

              {!owner && (
                <label className="admin-check">
                  <input type="checkbox" checked={isClaimed} onChange={(e) => setIsClaimed(e.target.checked)} />
                  <span>
                    Owner has claimed this site
                    <small>
                      Leave off for sites you list on someone&apos;s behalf. Unclaimed listings get a claim link, and
                      their links stay nofollow until claimed.
                    </small>
                  </span>
                </label>
              )}

              <div className="grid gap-2 md:max-w-md">
                <span id="bundle-juror" className="admin-eyebrow">
                  Pre-created for juror (bundle, optional)
                </span>
                <Select
                  labelledBy="bundle-juror"
                  value={jurorId}
                  onChange={setJurorId}
                  placeholder={jurors === undefined ? "Loading…" : "None"}
                  options={[
                    { value: "", label: "None" },
                    ...(jurors ?? []).map((j) => ({ value: j.id, label: j.claimed ? `${j.name} (claimed)` : j.name })),
                  ]}
                />
                <span className="text-xs text-black/55">
                  The juror&apos;s claim link claims this listing too. Pick their own site.
                </span>
              </div>
            </section>

            <section className="admin-panel grid gap-6" aria-labelledby="lifecycle-heading">
              <p id="lifecycle-heading" className="admin-eyebrow">Lifecycle</p>

              <fieldset>
                <legend className="sr-only">Status</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {STATUS_OPTIONS.map((o) => {
                    const on = status === o.value;
                    return (
                      <label
                        key={o.value}
                        className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 ${
                          on ? "border-black" : "border-black/10 hover:border-black/40"
                        }`}
                      >
                        <input
                          type="radio"
                          name="status"
                          value={o.value}
                          checked={on}
                          onChange={() => setStatus(o.value)}
                          className="mt-1 h-4 w-4 shrink-0 accent-black"
                        />
                        <span className="grid gap-1">
                          <span className="text-sm font-medium">{o.label}</span>
                          <span className="text-xs leading-relaxed text-black/55">{o.note}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {status === "in_voting" && (
                <label className="grid gap-2 md:max-w-xs">
                  <span className="admin-eyebrow">Voting ends</span>
                  <input
                    type="datetime-local"
                    required
                    value={votingEnds}
                    onChange={(e) => setVotingEnds(e.target.value)}
                    className="admin-input admin-mono"
                  />
                  <span className="text-xs text-black/55">Your local time. Defaults to {VOTING_DAYS} days from now.</span>
                </label>
              )}

              {status === "awarded" && (
                <fieldset>
                  <legend className="admin-eyebrow mb-3">Awards (at least one)</legend>
                  <div className="grid gap-3">
                    {AWARDS.map((a) => (
                      <label key={a.slug} className="admin-check">
                        <input
                          type="checkbox"
                          checked={awards.includes(a.slug)}
                          onChange={() => toggleAward(a.slug)}
                        />
                        <span className="flex items-center gap-3">
                          <span className="admin-award">{a.short}</span>
                          {a.name}
                        </span>
                      </label>
                    ))}
                  </div>
                  <label className="mt-4 grid gap-2">
                    <span className="admin-eyebrow">Why (required, logged)</span>
                    <input
                      value={awardReason}
                      onChange={(e) => setAwardReason(e.target.value)}
                      placeholder="e.g. Won Site of the Day before the platform launched"
                      className="admin-input"
                    />
                  </label>
                </fieldset>
              )}

              {(status === "awarded" || status === "archived") && (
                <label className="grid gap-2 md:max-w-xs">
                  <span className="admin-eyebrow">Voting ended (optional)</span>
                  <input
                    type="datetime-local"
                    value={votingEnded}
                    onChange={(e) => setVotingEnded(e.target.value)}
                    className="admin-input admin-mono"
                  />
                  <span className="text-xs text-black/55">Your local time. Leave empty for now.</span>
                </label>
              )}
            </section>

            <section className="admin-panel grid gap-6" aria-labelledby="jury-heading">
              <p id="jury-heading" className="admin-eyebrow">Jury score (optional)</p>
              <label className="admin-check">
                <input type="checkbox" checked={withScores} onChange={(e) => setWithScores(e.target.checked)} />
                <span>
                  Add jury scores now
                  <small>Four pillars, 1.0 to 10.0. You can also score later on the review page.</small>
                </span>
              </label>
              {withScores && (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {PILLARS.map((p) => (
                      <label key={p.key} className="grid gap-1.5">
                        <span className="admin-eyebrow">{p.name}</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={1}
                          max={10}
                          step={0.1}
                          value={pillarDraft[p.key]}
                          onChange={(e) => setPillarDraft((d) => ({ ...d, [p.key]: e.target.value }))}
                          className="admin-input admin-mono"
                          placeholder="1.0–10.0"
                        />
                      </label>
                    ))}
                  </div>
                  <p className="flex items-baseline gap-3">
                    <span className="admin-eyebrow">Jury average</span>
                    <span className="admin-mono admin-score">{score(pillarAverage)}</span>
                  </p>
                </>
              )}
            </section>
          </div>

          {/* Right: media */}
          <section className="admin-panel grid min-w-0 gap-8" aria-labelledby="media-heading">
            <p id="media-heading" className="admin-eyebrow">Media</p>
            <div className="grid gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="admin-eyebrow">
                  Screenshots · {photos.length}/{LIMITS.gallery + 1}
                </p>
                <span className="text-xs text-black/55">The first is the cover</span>
              </div>
              {photos.length > 0 && (
                <ul className="grid grid-cols-2 gap-2">
                  {photos.map((p, i) => (
                    <li key={p.key} className="relative overflow-hidden rounded-xl border border-[var(--line)]" style={{ aspectRatio: "16 / 9" }}>
                      <img src={p.mockup?.preview ?? p.url} alt={`Screenshot ${i + 1}`} className="absolute inset-0 size-full object-cover object-top" />
                      <span className="absolute top-1.5 left-1.5 rounded-full bg-white px-2 py-0.5 text-[10px]">{i === 0 ? "Cover" : i + 1}</span>
                      {p.mockup && <span className="absolute top-1.5 right-1.5 rounded-full bg-black px-2 py-0.5 text-[10px] text-white">Mockup</span>}
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="admin-button admin-button-secondary" disabled={busy} onClick={() => setPhotosOpen(true)}>
                {photos.length ? "Edit photos" : "Add photos"}
              </button>
              <p className="text-xs text-black/55">
                Add every screenshot here, order them, and put each in a mockup scene or keep it as it is. PNG/JPG/WebP up to
                20 MB each, saved as WebP.
              </p>
            </div>

            <div className="grid gap-2">
              <MediaPicker
                id="video"
                label="Preview video (optional)"
                hint="MP4, WebM or MOV, up to 60 s. Compressed in this tab before upload."
                kind="video"
                aspect="16 / 9"
                file={video.file}
                onChange={(file, err) => {
                  setVideo({ file, error: err });
                  setVideoMockup(null);
                }}
              />
              <VideoQualityPicker value={videoQuality} onChange={setVideoQuality} disabled={busy} />
              {video.file && !video.error && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <button type="button" className="admin-text-link min-h-0" disabled={busy} onClick={() => video.file && setVideoStudio(URL.createObjectURL(video.file))}>
                    {videoMockup ? "Edit the scene" : "Put in a scene"}
                  </button>
                  {videoMockup && (
                    <>
                      <span className="text-black/55">In a scene: it goes up as the preview video, the original is kept.</span>
                      <button type="button" className="admin-text-link min-h-0" disabled={busy} onClick={() => setVideoMockup(null)}>
                        Use it as it is
                      </button>
                    </>
                  )}
                </div>
              )}
              {video.error && <p role="alert" className="text-xs font-medium">{video.error}</p>}
            </div>
          </section>
        </fieldset>

        <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-black/10 pt-8">
          <button type="submit" className="admin-button" disabled={busy}>
            {phase === "uploading"
              ? progress !== null && progress < 1
                ? `Compressing video ${Math.round(progress * 100)}%`
                : "Uploading…"
              : phase === "saving"
                ? "Saving…"
                : "Create listing"}
          </button>
          {busy && <span className="text-xs text-black/55">Keep this tab open.</span>}
          {error && (
            <p role="alert" className="text-sm font-medium">
              {error}
            </p>
          )}
        </div>
      </form>
      {photosOpen && (
        <PhotoStudio initial={photos} max={LIMITS.gallery + 1} onDone={setPhotos} onClose={() => setPhotosOpen(false)} />
      )}
      {videoStudio && video.file && (
        <VideoMockupStudio
          title={title.trim() || "New listing"}
          sourceUrl={videoStudio}
          initial={videoMockup?.file === video.file ? videoMockup.settings : null}
          saveLabel="Use this video"
          onSave={async (made, settings) => {
            if (video.file) setVideoMockup({ file: video.file, video: made, settings });
          }}
          onClose={closeVideoStudio}
        />
      )}
    </>
  );
}
