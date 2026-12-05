"use client";

import "@/app/studio/screens/create.css";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { showAlert, showError } from "@/components/admin/Alerts";
import { useMockupLibrary } from "@/components/admin/mockup/parts";
import { loadShot } from "@/lib/mockup/library";
import { formatDay } from "@/lib/storefront";
import { captionedNetworks, captionsFit, captionsForSave, NETWORK_LABEL, type Captions } from "@/lib/studio/captions";
import { draftCaptions, storyCaption, type DraftFacts } from "@/lib/studio/drafts";
import { createDraftStore } from "@/lib/studio/persist";
import { loadVideoFile, renderSceneVideo } from "@/lib/mockup/video";
import { badgeDay, badgeTier, parseAnyBadge } from "@/lib/studio/badges";
import { SHAPES, VIDEO_SIZES, badgeBox, loadBadge, renderBadgedPicture, renderFramedPicture, renderScenePicture, type MockupFormat } from "@/lib/studio/postImage";
import { POST_VIDEO_MAX_BYTES, uploadPostVideo } from "@/lib/studio/postVideo";
import { formatTbilisi } from "@/lib/studio/time";
import { CaptionEditor, StoryNetworks } from "../CaptionEditor";
import { useMedia } from "../hooks";
import { CheckIcon, LibraryIcon, PlusIcon, ReelIcon, TrashIcon } from "../icons";
import { LibrarySheet } from "../library/LibrarySheet";
import type { LibraryItem } from "../library/LibraryGrid";
import { ikUrl } from "../media";
import { EarlierGlyph, LaterGlyph, PlayGlyph } from "../queue/glyphs";
import { MEDIA_MAX, STORY_VIDEO_MAX, STORY_VIDEO_MIN, isStoryShape } from "../queue/mediaEdit";
import { uploadDeviceImage, uploadMadePicture, uploadMadeVideo } from "../queue/upload";
import { TimeSheet } from "../TimeSheet";
import { ConfirmSheet, PageHead, Segmented } from "../ui";
import { BadgeControls, PLAIN_LOOK, PicturePreview, SceneFields, startView, type Look } from "./PictureEditor";
import { ShapePicker } from "./ShapePicker";
import { SitePicker } from "./SitePicker";

// Create: a new post, top to bottom. The site it is about (optional) → its
// pictures and videos (the site's own, or from this device) → how each
// picture looks: as it is, or in a photo-mockup scene (the Cover tool: scene,
// background and device colour, framing) in the post's shape, with the
// site's award badge → captions → publish, schedule or keep as a draft.
//
// Uploads go up as they are added, so everything on this page is a URL and
// the work so far is kept on this device (lib/studio/persist.ts) until it
// becomes a post. The scene pictures are drawn and uploaded when the post is
// saved: the scenes themselves never leave this computer.
//
// Anything uploaded or made before is in the library (media.library): "From
// library" picks from it instead of uploading again, and /create?add=<id>,<id>
// (the Library page) adds those items once, then drops the parameter.

type ImageItem = {
  key: string;
  kind: "image";
  /** The image as it is. */
  url: string;
  /** The screenshot a scene uses: the image itself, or a mockup cover's original screenshot. */
  sourceUrl: string;
  width: number | null;
  height: number | null;
  role: string;
  look: Look;
};
type VideoItem = {
  key: string;
  kind: "video";
  /** The video as it is. */
  url: string;
  /** The video a scene uses: the video itself, or a preview video's original (admin Cover tool). */
  sourceUrl: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  role: string;
  look: Look;
};
type Item = ImageItem | VideoItem;

/** An item kept by an older version of this page (videos had no look then). */
function readItem(item: Item): Item {
  return { ...item, sourceUrl: item.sourceUrl ?? item.url, look: item.look ?? PLAIN_LOOK } as Item;
}

/** A finished picture or video of an item, for the look and shape it was made with. */
type Made = { sig: string; url: string };

/** Everything chosen and typed on this page, as kept between visits. */
type CreateDraft = {
  listingId: Id<"listings"> | null;
  items: Item[];
  shape: MockupFormat;
  story: boolean;
  captions: Captions | null;
  storyCaps: Captions | null;
  made: Record<string, Made>;
};

const drafts = createDraftStore<CreateDraft>("create-post");
const DRAFT_ID = "post";

function freshDraft(story: boolean): CreateDraft {
  return { listingId: null, items: [], shape: "portrait", story, captions: null, storyCaps: null, made: {} };
}

let seq = 0;
const newKey = () => `${Date.now().toString(36)}-${(seq += 1)}`;

/** Set on a background picture without a scene: drawn in the post's shape. */
const framed = (item: Item) => (!item.look.scene && item.look.frame ? item.look.frame : null);
const needsRender = (item: Item) => !!item.look.scene || !!item.look.badge || !!framed(item);
const sigOf = (item: Item, shape: MockupFormat) =>
  JSON.stringify([item.kind, item.look.scene ? item.sourceUrl : item.url, item.look, item.look.scene || framed(item) ? shape : null]);

/**
 * A library item (media.library) as a post item, used as it is like an
 * upload. One made in a scene keeps the screenshot or video it came from as
 * its source, so a new scene starts from the original. One whose source is
 * gone (deleted, or it failed its check) is a plain file: a new scene would
 * otherwise be drawn around the old scene picture.
 */
function itemFromLibrary(x: LibraryItem): Item {
  const source = x.mockup?.sourceUrl ?? null;
  const base = { key: newKey(), url: x.url, sourceUrl: source ?? x.url, width: x.width, height: x.height, look: PLAIN_LOOK };
  if (x.kind === "video") return { ...base, kind: "video", durationSec: x.durationSec, role: source ? "mockup" : x.role === "reel" ? "reel" : "video" };
  return { ...base, kind: "image", role: source ? "mockup" : "upload" };
}

/**
 * `next` added after `have`, as many as fit in `max` (`cut`: how many didn't).
 * In a post with nothing yet, the look previewed beforehand goes to the first.
 */
function withAdded(have: Item[], next: Item[], max: number, template: Look) {
  const added = next.slice(0, Math.max(0, max - have.length));
  if (have.length === 0 && added.length > 0 && (template.scene || template.badge)) added[0] = { ...added[0], look: template };
  return { all: [...have, ...added], cut: next.length - added.length };
}

/** Why a story can't take a library video, or null. Only its length counts: any picture or video can go in a scene, which is drawn 9:16. */
function storyLengthWhy(x: LibraryItem) {
  if (x.kind !== "video" || !x.durationSec) return null;
  return x.durationSec < STORY_VIDEO_MIN ? "Under 3 s" : x.durationSec > STORY_VIDEO_MAX ? "Over 60 s" : null;
}

/** One step: a glass section with its large number; `done` turns the number into a check. */
function Step({ n, title, aside, done, children }: { n: string; title: string; aside?: React.ReactNode; done?: boolean; children: React.ReactNode }) {
  return (
    <section className="st-step st-create-step st-glass" aria-labelledby={`step-${n}`}>
      <div className="st-create-step-head">
        <span className="st-create-n" data-done={done || undefined} aria-hidden="true">
          {n}
          {done && (
            <span className="st-create-n-done">
              <CheckIcon size={12} />
            </span>
          )}
        </span>
        <h2 id={`step-${n}`} className="st-h2">
          {title}
          {done && <span className="sr-only">, done</span>}
        </h2>
        {aside && <span className="st-create-aside">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * `addIds`: media ids to add from the library once (/create?add=<id>,<id>,
 * from the Library page); ids that aren't in the library are skipped.
 */
export function Create({ startAsStory, addIds = [] }: { startAsStory: boolean; addIds?: string[] }) {
  const router = useRouter();
  const wide = useMedia("(min-width: 1000px)");
  const lib = useMockupLibrary();

  // Where the last visit left off (the page mounts after the admin gate: client only).
  const [kept] = useState(() => drafts.get(DRAFT_ID));
  const [restored, setRestored] = useState(kept !== null && (kept.items.length > 0 || kept.listingId !== null));
  // "New story" (Home) starts a story even over a kept draft, when that draft could be one.
  const start = kept ? { ...kept, story: kept.story || (startAsStory && kept.items.length <= 1) } : freshDraft(startAsStory);
  const [listingId, setListingId] = useState<Id<"listings"> | null>(start.listingId);
  const [items, setItems] = useState<Item[]>(() => start.items.map(readItem));
  const [shape, setShape] = useState<MockupFormat>(start.shape === "story" ? "portrait" : start.shape);
  const [story, setStory] = useState(start.story);
  const [captions, setCaptions] = useState<Captions | null>(start.captions);
  const [storyCaps, setStoryCaps] = useState<Captions | null>(start.storyCaps);
  const [made, setMade] = useState<Record<string, Made>>(start.made);
  const [sel, setSel] = useState(0);
  // The look picked while there is no picture yet: previewed with a placeholder, given to the first picture added.
  const [template, setTemplate] = useState<Look>(PLAIN_LOOK);
  const [busy, setBusy] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"publish" | "schedule" | "library" | null>(null);
  const [saving, setSaving] = useState<"now" | "schedule" | "draft" | null>(null);
  // The ?add= ids once added (with what to tell about them), so they are added only once.
  const [link, setLink] = useState<{ key: string; note: string | null } | null>(null);
  // What the link brought: Start over begins again with these (never loses them).
  const [linkedItems, setLinkedItems] = useState<Item[]>([]);
  // The link landed on a post kept from the last visit: "added" to it, or that post was "full".
  const [onDraft, setOnDraft] = useState<"added" | "full" | null>(null);

  const finished = useRef(false);
  const snapshot = JSON.stringify({ listingId, items, shape, story, captions, storyCaps, made } satisfies CreateDraft);
  useEffect(() => {
    if (!finished.current) drafts.set(DRAFT_ID, JSON.parse(snapshot) as CreateDraft);
  }, [snapshot]);

  const site = useQuery(api.social.site, listingId ? { listingId } : "skip");
  const socialAuth = useAction(api.media.socialUploadAuth);
  const registerSocial = useMutation(api.media.registerSocial);
  const videoUploadUrl = useAction(api.media.socialVideoUploadUrl);
  const registerVideo = useMutation(api.media.registerSocialVideo);
  const createPost = useMutation(api.social.create);
  const publishPost = useMutation(api.social.publish);
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  // The library items a link asks for, read until they are added.
  const linkKey = addIds.join(",");
  const linkPending = linkKey !== "" && link?.key !== linkKey;
  const linked = useQuery(api.media.libraryByIds, linkPending ? { ids: addIds } : "skip");

  // The list as it is now, for uploads that finish later (the list may have changed meanwhile).
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);

  const max = story ? 1 : MEDIA_MAX;
  const effShape: MockupFormat = story ? "story" : shape;
  const current = items[Math.min(sel, items.length - 1)] ?? null;
  const look = current?.look ?? template;
  const noun = current?.kind === "video" ? "video" : "picture";
  const awards = site?.awards ?? [];
  const siteName = site?.slug ?? "post";


  /** A new post: empty, or with just what a library link brought. */
  function startOver() {
    const d = freshDraft(startAsStory);
    const keep = linkedItems.slice(0, MEDIA_MAX).map((it) => ({ ...it, key: newKey() }));
    setListingId(d.listingId);
    setItems(keep);
    setShape("portrait");
    setStory(keep.length > 1 ? false : d.story);
    setCaptions(null);
    setStoryCaps(null);
    setMade({});
    setTemplate(PLAIN_LOOK);
    setSel(0);
    setRestored(false);
    setOnDraft(null);
  }

  // ── Pictures and videos ───────────────────────────────────────────────
  const tooMany = story ? "A story is one picture or video." : `A post holds ${MEDIA_MAX} pictures and videos at most.`;

  function addItems(next: Item[]) {
    if (!next.length) return;
    const have = latest.current;
    const { all, cut } = withAdded(have, next, max, template);
    if (cut > 0) showAlert(tooMany);
    if (all.length === have.length) return;
    latest.current = all;
    setSel(have.length);
    setItems(all);
  }

  async function uploadPhotos(list: FileList | null) {
    const files = Array.from(list ?? []).slice(0, Math.max(0, max - latest.current.length));
    if (!files.length) return;
    const out: Item[] = [];
    try {
      for (const [i, file] of files.entries()) {
        setBusy(files.length > 1 ? `Uploading picture ${i + 1} of ${files.length}…` : "Uploading the picture…");
        const p = await uploadDeviceImage(file, siteName, socialAuth, (args) => registerSocial(args));
        out.push({ key: newKey(), kind: "image", url: p.url, sourceUrl: p.url, width: p.width ?? null, height: p.height ?? null, role: "upload", look: PLAIN_LOOK });
      }
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
      addItems(out);
    }
  }

  async function uploadVideo(file: File | undefined) {
    if (!file) return;
    try {
      setBusy("Reading the video…");
      const v = await uploadPostVideo(file, siteName, videoUploadUrl, (args) => registerVideo(args), setBusy);
      addItems([{ key: newKey(), kind: "video", url: v.url, sourceUrl: v.url, width: v.width, height: v.height, durationSec: v.durationSec, role: "video", look: PLAIN_LOOK }]);
      showAlert(v.converted ? "Video converted to MP4 and added." : "Video added.", "success");
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    [next[from], next[to]] = [next[to], next[from]];
    setItems(next);
    setSel(to);
  }

  function remove(i: number) {
    setItems(items.filter((_, k) => k !== i));
    setSel(Math.max(0, sel > i ? sel - 1 : Math.min(sel, items.length - 2)));
  }

  function setLook(next: Look) {
    if (!current) {
      setTemplate(next);
      return;
    }
    setItems(items.map((it) => (it.key === current.key ? { ...it, look: next } : it)));
  }

  /** A new shape: every scene is framed again for it (framing is per shape; colours and the screenshot's place stay). */
  function reframe(next: MockupFormat) {
    const frame = (l: Look): Look => {
      const m = l.scene && lib.mockups.find((x) => x.recipe.id === l.scene!.scene);
      return m && l.scene ? { ...l, scene: { scene: l.scene.scene, ...startView(m, next, l.scene) } } : l;
    };
    setItems(items.map((it) => ({ ...it, look: frame(it.look) })));
    setTemplate(frame(template));
  }

  function pickShape(next: MockupFormat) {
    if (next === shape) return;
    setShape(next);
    if (!story) reframe(next);
  }

  function pickStory(next: boolean) {
    if (next === story) return;
    if (next && items.length > 1) {
      showAlert("A story is one picture or video: remove the others first.");
      return;
    }
    setStory(next);
    reframe(next ? "story" : shape);
  }

  function pickSite(id: Id<"listings"> | null) {
    setListingId(id);
    setCaptions(null);
    setStoryCaps(null);
    // Another site's own award does not carry over; a badge picked from "Every badge" stays.
    const tied = (badge: Look["badge"]) => !!badge && !parseAnyBadge(badge.award);
    setItems(items.map((it) => (tied(it.look.badge) ? { ...it, look: { ...it.look, badge: null } } : it)));
    if (tied(template.badge)) setTemplate({ ...template, badge: null });
  }

  // What is in the post already: every item's URL, and the screenshot or video behind it.
  const inPost = new Set(items.flatMap((i) => [i.url, i.sourceUrl]));

  // ── From a link: /create?add=<id>,<id> ────────────────────────────────
  // Added once, as soon as the items are read (to the work kept from the last
  // visit, if any), skipping what is in the post already and keeping to `max`.
  // On a kept post with items, the banner says so and offers a post with only these.
  if (linkPending && linked !== undefined) {
    const brought = linked.map(itemFromLibrary);
    const { all, cut } = withAdded(items, brought.filter((x) => !inPost.has(x.url)), max, template);
    const missing = addIds.length - linked.length;
    setLinkedItems(brought);
    setOnDraft(items.length === 0 ? null : all.length > items.length ? "added" : cut > 0 ? "full" : null);
    setLink({
      key: linkKey,
      note:
        cut > 0
          ? tooMany
          : linked.length === 0
            ? addIds.length === 1
              ? "That upload is no longer in the library."
              : "Those uploads are no longer in the library."
            : missing > 0
              ? "Some of those uploads are no longer in the library."
              : null,
    });
    if (all.length > items.length) {
      setItems(all);
      setSel(items.length);
    }
  }
  // Then the link leaves the address (so a reload doesn't add them again), the draft and the page stay as they are.
  useEffect(() => {
    if (!link) return;
    if (link.note) showAlert(link.note);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("add")) return;
    url.searchParams.delete("add");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [link]);

  // ── Captions ──────────────────────────────────────────────────────────
  const badged = items.find((i) => !!i.look.badge);
  // The award the captions name: the site's own, or the one picked from "Every badge".
  const anyBadge = badged?.look.badge ? parseAnyBadge(badged.look.badge.award) : null;
  const award = anyBadge
    ? { name: badgeTier(anyBadge.tier)?.name ?? anyBadge.tier, date: badgeDay(anyBadge) ?? "" }
    : badged
      ? awards.find((a) => a.slug === badged.look.badge?.award)
      : undefined;
  const facts: DraftFacts = {
    title: site?.title,
    studio: site?.studio,
    tagline: site?.tagline,
    pageUrl: site?.pageUrl,
    tierName: award?.name,
    date: award && /^\d{4}-\d{2}-\d{2}$/.test(award.date) ? formatDay(award.date) : undefined,
  };
  const captionDrafts: Captions = site ? draftCaptions(award ? "award" : "listing", facts) : {};
  const label = storyCaption(facts);
  const feedCaptions = captions ?? captionDrafts;
  const storyCaptions = storyCaps ?? { instagram: label, facebook: label };
  const finalCaptions = story ? storyCaptions : feedCaptions;
  const networks = captionedNetworks(finalCaptions);

  // ── What is missing ───────────────────────────────────────────────────
  const first = items[0];
  const storyProblem = !story || !first
    ? null
    : first.kind === "image" && !first.look.scene && !framed(first) && !(first.width && first.height && isStoryShape(first.width, first.height))
      ? "A story is 9:16. Put this picture in a scene (it is drawn 9:16), or use a 1080 × 1920 picture."
      : first.kind === "video" && !first.look.scene && !framed(first) && first.width && first.height && !isStoryShape(first.width, first.height)
        ? `A story video is 9:16, and this one is ${first.width} × ${first.height}. Put it in a scene (it is drawn 9:16), or use a 9:16 video.`
        : null;
  const sceneOff = items.some((i) => i.look.scene && made[i.key]?.sig !== sigOf(i, effShape)) && lib.folder !== "ready";
  const problem =
    items.length === 0
      ? "Add a picture or a video first."
      : storyProblem
        ? storyProblem
        : sceneOff
          ? "Connect the mockup folder (step 03) to draw the scenes. Scenes work in Chrome or Edge on your computer."
          : networks.length === 0
            ? "Give at least one network a caption."
            : !captionsFit(finalCaptions)
              ? "A caption is over its network's limit."
              : null;
  const ready = problem === null && busy === null && saving === null;
  const draftReady = items.length > 0 && !storyProblem && !sceneOff && busy === null && saving === null;

  // ── Saving ────────────────────────────────────────────────────────────
  /** Draws and uploads every scene or badged picture or video that isn't made yet; returns the post's media in order. */
  async function makeMedia() {
    const out: { kind: "image" | "video"; url: string; role: string }[] = [];
    const nextMade = { ...made };
    const todo = items.filter((i) => needsRender(i) && made[i.key]?.sig !== sigOf(i, effShape)).length;
    let n = 0;
    for (const [i, item] of items.entries()) {
      if (!needsRender(item)) {
        out.push({ kind: item.kind, url: item.url, role: item.role });
        continue;
      }
      const sig = sigOf(item, effShape);
      const done = nextMade[item.key];
      if (done?.sig === sig) {
        out.push({ kind: item.kind, url: done.url, role: item.look.scene ? "mockup" : item.kind === "video" ? "video" : "graphic" });
        continue;
      }
      n += 1;
      const what = item.kind === "video" ? "video" : "picture";
      const step = todo > 1 ? `Making ${what} ${n} of ${todo}` : `Making the ${what}`;
      setBusy(`${step}…`);
      const scene = item.look.scene ? lib.mockups.find((x) => x.recipe.id === item.look.scene!.scene) : null;
      if (item.look.scene && !scene) throw new Error(`Item ${i + 1}: its scene is not in the mockup folder.`);
      const settings = item.look.scene ? { ...item.look.scene, format: effShape, ...(item.look.badge ? { badge: item.look.badge } : {}) } : null;
      // The background picture: the scene's own (instead of its colour), or the one the item is set on.
      const frame = framed(item);
      const bgUrl = item.look.scene?.bgImage ?? frame?.image ?? null;
      const backdrop = bgUrl ? await loadShot(bgUrl) : null;
      let picked;
      if (item.kind === "video") {
        const badge = item.look.badge;
        const art = badge ? await loadBadge(badge) : null;
        const video = await renderSceneVideo({
          source: await loadVideoFile(item.look.scene ? item.sourceUrl : item.url),
          scene: scene && item.look.scene ? { layers: await scene.load(), view: item.look.scene, backdrop } : null,
          ...(item.look.scene || frame ? VIDEO_SIZES[effShape] : {}),
          frame: frame && backdrop ? { image: backdrop, scale: frame.scale } : null,
          badge: art && badge ? { image: art, place: (w, h) => badgeBox(w, h, badge, art.width / art.height) } : null,
          keepAudio: true,
          maxBytes: POST_VIDEO_MAX_BYTES,
          maxBitrate: 8_000_000,
          onProgress: (p) => setBusy(`${step}: ${Math.round(p * 100)}%`),
        });
        setBusy(`${step}: uploading…`);
        picked = await uploadMadeVideo(video, siteName, videoUploadUrl, (args) => registerVideo(args), settings ? { source: item.sourceUrl, mockup: settings } : null);
      } else if (scene && item.look.scene && settings) {
        const picture = await renderScenePicture(await scene.load(), await loadShot(item.sourceUrl), item.look.scene, effShape, item.look.badge, backdrop);
        picked = await uploadMadePicture(picture, siteName, socialAuth, (args) => registerSocial(args), { source: item.sourceUrl, mockup: settings });
      } else if (frame && backdrop) {
        const picture = await renderFramedPicture(await loadShot(item.url), backdrop, frame.scale, effShape, item.look.badge);
        picked = await uploadMadePicture(picture, siteName, socialAuth, (args) => registerSocial(args));
      } else {
        const picture = await renderBadgedPicture(await loadShot(item.url), item.look.badge!);
        picked = await uploadMadePicture(picture, siteName, socialAuth, (args) => registerSocial(args));
      }
      nextMade[item.key] = { sig, url: picked.url };
      setMade({ ...nextMade });
      out.push({ kind: item.kind, url: picked.url, role: picked.role });
    }
    return out;
  }

  async function finish(mode: "now" | "schedule" | "draft", at?: number) {
    setSaving(mode);
    let id: Id<"socialPosts"> | null = null;
    try {
      const media = await makeMedia();
      setBusy("Saving the post…");
      const post = await createPost({
        kind: "custom",
        listingId: listingId ?? undefined,
        facts: { madeIn: "studio", shape: effShape },
        captions: captionsForSave(finalCaptions),
        media,
        placement: story ? "story" : "feed",
      });
      id = post.id;
      // It is a post now: the queue holds it, so the kept draft goes.
      finished.current = true;
      drafts.set(DRAFT_ID, null);
      if (mode !== "draft") await publishPost({ id, at });
      showAlert(mode === "draft" ? "Saved to the queue." : mode === "now" ? "Publishing." : `Scheduled for ${formatTbilisi(at!)}.`, "success");
      router.push(`/queue?${mode === "schedule" ? "status=scheduled&" : mode === "draft" ? "" : "status=all&"}post=${id}`);
    } catch (err) {
      showError(err);
      // The post was saved even if publishing it was refused: open it in the queue to fix it there.
      if (id) router.push(`/queue?post=${id}`);
      throw err;
    } finally {
      setBusy(null);
      setSaving(null);
    }
  }

  // ── Layout ────────────────────────────────────────────────────────────
  const sceneName = look.scene ? (lib.mockups.find((m) => m.recipe.id === look.scene!.scene)?.recipe.label ?? "Scene") : "As it is";
  const preview = (
    <PicturePreview
      key={current?.key ?? "template"}
      lib={lib}
      look={look}
      shape={effShape}
      sourceUrl={current?.sourceUrl ?? null}
      plainUrl={current?.url ?? null}
      plainSize={current?.width && current.height ? { width: current.width, height: current.height } : null}
      video={current?.kind === "video"}
    />
  );
  const size = current?.kind === "video" ? VIDEO_SIZES[effShape] : SHAPES[effShape];
  const previewNote = look.scene
    ? current?.kind === "video"
      ? `Made as a ${size.width} × ${size.height} MP4 with its sound when you save; this takes a while for a long video. The video it came from is kept, so it can be changed later.`
      : current
        ? `Drawn ${size.width} × ${size.height} (${SHAPES[effShape].ratio}) when you save. The screenshot it came from is kept, so the picture can be changed later.`
        : "Previewed with a placeholder: the first picture or video you add lands in this scene."
    : current && look.frame
      ? `Made ${size.width} × ${size.height} (${SHAPES[effShape].ratio}) on the background picture when you save${current.kind === "video" ? ", with its sound" : ""}.`
      : current
      ? look.badge
        ? `This ${noun} goes out as it is, with the badge on it.`
        : `This ${noun} goes out as it is. Pick a scene to put it on a device.`
      : "Every scene is listed in step 03. Pick one to preview it before adding a picture or video.";

  const steps = (
    <>
      <Step n="01" title="Site" aside={site?.title ?? (listingId ? "…" : "None")} done={!!listingId}>
        <SitePicker value={listingId} onPick={pickSite} />
      </Step>

      <Step n="02" title="Pictures" aside={`${items.length} of ${max}`} done={items.length > 0}>
        <div className="st-pe-row">
          <Segmented
            kind="radio"
            size="sm"
            label="Where it shows"
            value={story ? "story" : "feed"}
            onChange={(v) => pickStory(v === "story")}
            options={[
              { value: "feed", label: "Feed post" },
              { value: "story", label: "Story" },
            ]}
          />
        </div>
        {!story && <ShapePicker value={shape} onChange={pickShape} />}
        <p className="st-note">{story ? "A story is one 9:16 picture or video, for Instagram and Facebook." : `${SHAPES[shape].hint}. Scene pictures and videos are made in this shape; files used as they are keep their own.`}</p>

        {items.length > 0 && (
          <ol className="st-pe-strip" aria-label="Pictures in posting order">
            {items.map((it, i) => {
              const done = made[it.key]?.sig === sigOf(it, effShape) ? made[it.key].url : null;
              return (
                <li key={it.key} className="st-pe-item">
                  <button type="button" className="st-pe-thumb" aria-pressed={i === sel} aria-label={`Picture ${i + 1}${it.kind === "video" ? " (video)" : ""}`} onClick={() => setSel(i)}>
                    {it.kind === "video" ? (
                      <>
                        <video src={`${done ?? it.url}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} />
                        <span className="st-pe-play" aria-hidden="true">
                          <PlayGlyph size={16} />
                        </span>
                      </>
                    ) : (
                      <img src={ikUrl(done ?? it.url, 320)} alt="" decoding="async" draggable={false} />
                    )}
                    <span className="st-mchip st-pe-n">{i + 1}</span>
                    {it.look.scene && <span className="st-mchip st-pe-tag">Scene</span>}
                    {!it.look.scene && it.look.frame && <span className="st-mchip st-pe-tag">Background</span>}
                    {!it.look.scene && !it.look.frame && it.look.badge && <span className="st-mchip st-pe-tag">Badge</span>}
                  </button>
                  <span className="st-pe-acts">
                    <button type="button" className="st-icon-btn is-plain" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${i + 1} earlier`}>
                      <EarlierGlyph size={18} />
                    </button>
                    <button type="button" className="st-icon-btn is-plain" onClick={() => move(i, i + 1)} disabled={i === items.length - 1} aria-label={`Move ${i + 1} later`}>
                      <LaterGlyph size={18} />
                    </button>
                    <button type="button" className="st-icon-btn is-plain" onClick={() => remove(i)} aria-label={`Remove ${i + 1}`}>
                      <TrashIcon size={18} />
                    </button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        <div className="st-pe-add">
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const list = e.currentTarget.files;
              uploadPhotos(list).finally(() => {
                if (photoInput.current) photoInput.current.value = "";
              });
            }}
          />
          <input
            ref={videoInput}
            type="file"
            accept="video/mp4,video/quicktime,video/*"
            hidden
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              uploadVideo(f).finally(() => {
                if (videoInput.current) videoInput.current.value = "";
              });
            }}
          />
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => photoInput.current?.click()} disabled={busy !== null || items.length >= max}>
            <PlusIcon size={17} /> Upload photos
          </button>
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => videoInput.current?.click()} disabled={busy !== null || items.length >= max}>
            <ReelIcon size={17} /> Upload video
          </button>
          <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => setSheet("library")} disabled={busy !== null || items.length >= max} aria-haspopup="dialog">
            <LibraryIcon size={17} /> From library
          </button>
          {busy && !saving && (
            <span className="st-note" role="status">
              {busy}
            </span>
          )}
        </div>

        {site && (site.images.length > 0 || site.video) && (
          <div className="st-stack">
            <p className="st-eyebrow">From {site.title} · tap to add</p>
            <div className="st-create-shots">
              {site.images.map((img) => {
                const on = inPost.has(img.url) || (img.sourceUrl ? inPost.has(img.sourceUrl) : false);
                return (
                  <button
                    key={img.url}
                    type="button"
                    className="st-create-shot"
                    aria-pressed={on}
                    disabled={on || items.length >= max}
                    aria-label={img.role === "cover" ? "Add the cover" : "Add this screenshot"}
                    onClick={() =>
                      addItems([{ key: newKey(), kind: "image", url: img.url, sourceUrl: img.sourceUrl ?? img.url, width: img.width, height: img.height, role: "screenshot", look: PLAIN_LOOK }])
                    }
                  >
                    <img src={ikUrl(img.url, 240)} alt="" loading="lazy" decoding="async" draggable={false} />
                    {on && (
                      <span className="st-create-check" aria-hidden="true">
                        <CheckIcon size={12} />
                      </span>
                    )}
                  </button>
                );
              })}
              {site.video && (
                <button
                  type="button"
                  className="st-create-shot st-pe-shot-video"
                  aria-pressed={inPost.has(site.video.url) || (site.video.sourceUrl ? inPost.has(site.video.sourceUrl) : false)}
                  disabled={inPost.has(site.video.url) || (site.video.sourceUrl ? inPost.has(site.video.sourceUrl) : false) || items.length >= max}
                  aria-label="Add the preview video"
                  onClick={() => {
                    const v = site.video!;
                    addItems([{ key: newKey(), kind: "video", url: v.url, sourceUrl: v.sourceUrl ?? v.url, width: v.width, height: v.height, durationSec: v.durationSec, role: "preview", look: PLAIN_LOOK }]);
                  }}
                >
                  <video src={`${site.video.url}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} />
                  <span className="st-pe-play" aria-hidden="true">
                    <PlayGlyph size={16} />
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </Step>

      <Step n="03" title="Look" aside={`${current ? `${current.kind === "video" ? "Video" : "Picture"} ${Math.min(sel, items.length - 1) + 1} · ` : ""}${sceneName}`}>
        {!wide && (
          <div className="st-pe-stage">
            {preview}
            <p className="st-note">{previewNote}</p>
          </div>
        )}
        <SceneFields lib={lib} look={look} shape={effShape} onLook={setLook} />
        <div className="st-stack">
          <h3 className="st-h3">Award badge</h3>
          <BadgeControls awards={awards} badge={look.badge} onBadge={(badge) => setLook({ ...look, badge })} />
        </div>
      </Step>

      <Step
        n="04"
        title={story ? "Where" : "Captions"}
        aside={networks.length ? networks.map((n) => NETWORK_LABEL[n]).join(" · ") : "No network yet"}
        done={networks.length > 0 && captionsFit(finalCaptions)}
      >
        {story ? (
          <StoryNetworks value={storyCaptions} onChange={setStoryCaps} label={label} />
        ) : (
          <>
            <CaptionEditor value={feedCaptions} onChange={setCaptions} drafts={captionDrafts} />
            {captions && site && (
              <button type="button" className="st-btn st-btn-quiet st-btn-sm st-create-start" onClick={() => setCaptions(null)}>
                Back to the drafts
              </button>
            )}
          </>
        )}
      </Step>

      <Step n="05" title="Publish">
        <p className="st-create-summary" data-ready={problem === null || undefined} aria-live="polite">
          {problem ? (
            <span className={items.length === 0 ? undefined : "st-danger-text"}>{problem}</span>
          ) : (
            <>
              {story ? "A story" : items.length > 1 ? `A carousel of ${items.length}` : items[0]?.kind === "video" ? "One video" : "One picture"} to{" "}
              <strong>{networks.map((n) => NETWORK_LABEL[n]).join(", ")}</strong>.
            </>
          )}
        </p>
        {saving && busy && (
          <p className="st-note" role="status">
            {busy}
          </p>
        )}
        <div className="st-actions st-create-publish">
          <button type="button" className="st-btn" disabled={!ready} data-busy={saving === "now"} onClick={() => setSheet("publish")}>
            Publish now
          </button>
          <button type="button" className="st-btn st-btn-ghost" disabled={!ready} data-busy={saving === "schedule"} onClick={() => setSheet("schedule")}>
            Schedule
          </button>
          <button type="button" className="st-btn st-btn-quiet st-span" disabled={!draftReady} data-busy={saving === "draft"} onClick={() => finish("draft").catch(() => {})}>
            Save as draft
          </button>
        </div>
      </Step>
    </>
  );

  return (
    <>
      <PageHead section="Create" title="Create." />
      {(restored || onDraft) && (
        <div className="st-create-restored st-glass" role="status">
          <span>{onDraft === "added" ? "Added to your last post." : onDraft === "full" ? "Your last post is full." : "Picked up where you left off."}</span>
          <button type="button" className="st-btn st-btn-quiet st-btn-sm" onClick={startOver} disabled={saving !== null || busy !== null}>
            {onDraft ? (linkedItems.length === 1 ? "Use only this" : "Use only these") : "Start over"}
          </button>
        </div>
      )}
      {wide ? (
        <div className="st-create">
          <div className="st-create-steps">{steps}</div>
          <aside className="st-create-side st-glass" aria-label="Preview">
            {preview}
            <p className="st-note">{previewNote}</p>
          </aside>
        </div>
      ) : (
        <div className="st-create st-create-steps">{steps}</div>
      )}
      <ConfirmSheet
        open={sheet === "publish"}
        onClose={() => setSheet(null)}
        title="Publish now?"
        confirmLabel="Publish now"
        body={
          <>
            {story ? "The story" : "The post"} goes out right away to <strong>{networks.map((n) => NETWORK_LABEL[n]).join(", ")}</strong>.
          </>
        }
        onConfirm={() => finish("now")}
      />
      <TimeSheet open={sheet === "schedule"} onClose={() => setSheet(null)} title="Schedule" confirmLabel="Schedule" onPick={(at) => finish("schedule", at)} />
      <LibrarySheet
        open={sheet === "library"}
        onClose={() => setSheet(null)}
        title="Add from library"
        subtitle={story ? "A story takes one picture or video." : undefined}
        max={Math.max(0, max - items.length)}
        alreadyIn={inPost}
        disabledReason={story ? storyLengthWhy : undefined}
        onAdd={(picked) => addItems(picked.map(itemFromLibrary))}
      />
    </>
  );
}
