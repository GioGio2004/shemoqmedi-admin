# Posts in the Studio: making and editing (contract)

How a post gets its pictures and videos, how it is changed afterwards and how
it is deleted. Nothing here publishes: making and editing only save.

Files: `components/studio/create/*` (Create), `components/studio/queue/*` (the
post sheet), `lib/studio/postImage.ts`, `lib/studio/postVideo.ts`,
`lib/mockup/*` and `components/admin/mockup/*` (the Cover tool, shared with
the admin's listing covers), `convex/social.ts`, `convex/media.ts`,
`convex/lib/mediaEntry.ts`, `convex/lib/mockup.ts`.

The older design templates (glass, swiss, kinetic, magazine, bento), the reel
editor and the voiceover reels were removed on 2026-12-02, with their
connector tools. Rows they left keep their files; `media.design` holds their
old recipes and nothing reads it.

## 1. Pictures

A post picture is one of:

- **an image as it is**: a listing's cover or screenshot, or an image from the
  device (`uploadDeviceImage`: JPEG or PNG, at most 4096 px wide, 8192 px
  tall, 5 MB; anything else is redrawn as a JPEG);
- **a scene picture**: a screenshot in a licensed photo-mockup scene, drawn in
  the browser with WebGL (`renderScenePicture`) in the post's shape;
- either of the two **with the site's award badge** drawn on it.

Pictures are rendered at twice their size and scaled down, with the texture
detail level biased to the sharper mipmap (`drawMockup` in
`lib/mockup/compose.ts`): small text on the screen stays crisp.

Shapes (`SHAPES` in `lib/studio/postImage.ts`), each with where it works
best (shown on the shape cards, `components/studio/create/ShapePicker.tsx`):
portrait 4:5 (1440 × 1800; Instagram, Facebook, LinkedIn: best for the feed
and LinkedIn), square (1440 × 1440; every network), vertical 9:16 (1080 ×
1920; Reels, TikTok, Shorts, LinkedIn video: best for videos; Instagram pads a
9:16 feed picture to 4:5), wide 16:9 (1920 × 1080; YouTube, X, websites),
story 9:16 (1080 × 1920; the Story placement only).

The scenes are read from the mockup folder on the computer (File System
Access API) and never uploaded: the mockups-design.com licence forbids
sharing the mockups or an editable copy. So scenes work in Chrome or Edge on
a computer; on a phone the Studio still uploads photos and videos, uses
pictures as they are and adds badges. Only the flattened JPEG is uploaded.

A scene whose flat background reaches every edge of its photo
(`recipe.extend`, set by `cover-studio/build_library.py`) can be zoomed out
past the photo; the background colour continues around it. Other scenes cover
the shape and are framed by pan and zoom. `frameScene` gives the starting
framing around the scene's screen.

Every badge is always on offer (`BadgeControls`, since 2026-12-03, Giorgi: "we
need it 100% all of them"). A badge's `award` is one of two things
(`lib/studio/badges.ts`):

- a real award's slug: the site's own award, the storefront's art for it
  (`/badge/<award slug>/png?shape=seal|tag|spine&theme=light|dark`; the spine has one look per award and ignores the theme), gone if the
  award is revoked;
- `any:<TIER>:<value>`: any of the six badges (SOTD, SOTM, SOTY, HM, BSC,
  F100) with the date, month, year or First 100 number set by hand, drawn by
  the Studio itself at `/api/studio/badge` (admins only; the artwork is a copy
  of the storefront's in `lib/badge/art.ts`, server only). Nothing checks
  that the site holds it: that is the editor's call, and the storefront still
  never serves a badge for an award that does not exist.
`badgeBox` places it: a corner or the middle of the left or right edge, a
width as a share of the picture's width, a margin of 4.5% of the shorter side
(none for the spine, a tab that sits flush against the edges).

### Storing

1. `media.socialUploadAuth({ name, contentType })` → signed ImageKit upload
   into `/social/graphics`.
2. `media.registerSocial({ url, fileId, filePath, size, width, height,
   contentType, source?, mockup? })` → `Id<"media">`. For a scene picture,
   `source` is the screenshot's URL and `mockup` the scene settings
   (`vMockup`: scene, zoom, pan, focus, fit, background and device colour,
   `format`, `badge`). When we hold the source (a listing screenshot, a Studio
   upload) the row gets `mockupOf` + `mockup`, and the picture can be opened
   and changed again.

The Studio offers these pictures again through the library (section 4).
`media.recentSocial({ limit? })` (pictures only, newest first, each with
`mockup`, never a mockup's source) is kept, but no Studio screen uses it.

Device scenes have a **screen edge colour** besides the device colour: the
band of glass or frame around the screen (`recipe.bezel`, measured by
`cover-studio/bezel.py`: its own colour and its width past the screen on each
side). The renderer swaps that colour and keeps the light on it; it is stored
as `bezel` in the mockup settings. On the band's outer rim (where the old
colour fades into the body or the background, and the body's lit chamfer
sits) nothing may stand out from the new colour towards the old one, so no
thin line of the old colour is left around the new edge.

## 2. Videos

"Upload video" (`lib/studio/postVideo.ts`): an MP4 (H.264 or HEVC) of 100 MB
or less goes to R2 as it is; anything else is converted in the browser to an
H.264 + AAC MP4 (at most 1920 px on its longer side, sound kept).
`media.socialVideoUploadUrl({ name, size })` signs the upload
(`social/uploads/<name>-video-<id>.mp4`), `media.registerSocialVideo` records
it and returns its public URL. There is no video editor.

A video can go in a scene too, with the badge: `renderSceneVideo`
(`lib/mockup/video.ts`) decodes it with mediabunny, draws each frame into the
scene with the same renderer as pictures, and encodes an H.264 MP4 (sound
kept for posts) at `VIDEO_SIZES[shape]` (1080 × 1350, 1080 × 1080,
1920 × 1080, 1080 × 1920), up to 180 s, with a bitrate that keeps it under
100 MB. `media.registerSocialVideo` then takes `source` + `mockup` like
`registerSocial` (the recipe is kept when the source is a video we hold).
The source video is read from R2 in the browser: the bucket's CORS must allow
GET from the Studio. Listing preview videos get the same tool in the admin
(1920 × 1080, no sound, 60 s, 40 MB; `listings.applyMockup` on the video).

## 3. Create (`/create`, `/create?shape=story`)

Site (optional) → pictures and videos (the site's own from `social.site`, or
from the device) → the look of each picture (as it is or a scene, the shape,
the badge) → captions → publish, schedule or save as a draft.

Uploads go up when they are added, so the page's work is all URLs and is kept
on the device (`lib/studio/persist.ts`, key `create-post`). Scene pictures are
drawn and uploaded when the post is saved. The post is created with
`social.create({ kind: "custom", listingId?, captions, media, placement })`.

`social.site({ listingId })` → the site's texts, its images as they are now
(cover first; `sourceUrl` names the original screenshot of a mockup cover),
its preview video and its active awards, highest first.

## 4. The library (`/library`)

Every picture and video uploaded or made in the Studio, to use again instead
of uploading it again (`components/studio/library/*`; the Library tab sits
between Create and Reminders).

`media.library({ kind?: "image" | "video", limit? })` → `{ items, more }`,
newest first (`isLibraryRow` in `convex/lib/mediaEntry.ts`): pictures in
`/social/graphics` and `/social/carousels` (device uploads, scene pictures,
older renders and slides) and videos under `/social/` on R2 that a post can
carry: MP4s of 100 MB or less (device uploads, scene videos, reels; not the
removed reel editor's MOV / WebM clips). A scene's source is listed too (it
is the original upload); invalid files, listing screenshots and preview
videos never are. Each item is a `mediaEntry` plus `durationSec` (null for
pictures) and `mockup` (`{ sourceUrl, settings }` or null; its `sourceUrl`
is null when the source is gone, and the Studio then uses the file as a
plain one). `limit` is 60 by default and 200 at most; `more` says more match
past it, and past 200 the grid says "Showing the newest 200." instead of
"Show more".

**Known limit (TODO):** only the newest 2000 media rows are looked through
(`RECENT_SCAN`, as for `recentSocial`). As listing screenshots and preview
videos pile up, older Studio files drop out of the library with nothing to
say so. The fix: an index that reads only Studio files (a `studio` flag, or
a stored folder with `by_folder`), set in `registerSocial` and
`registerSocialVideo` with a backfill, and `media.library` paged with
Convex `paginate` (`usePaginatedQuery`) so "Show more" goes past 200.

`media.libraryByIds({ ids })` → those items in the order asked. Ids are plain
strings: one that isn't a media id, a missing or invalid row and a row
outside the library are skipped, a repeated id counts once, and only the
first 10 are read.

The page: All / Pictures / Videos, then the grid (`LibraryGrid`): clean
square tiles with what each is and when underneath ("Video · 0:24", "Scene
picture", "3 h ago"), nothing over the picture, 60 more at a time with "Show
more". A tap opens the picture view (with its download button). **Select**
picks several; a glass bar then offers **New post**, which opens
`/create?add=<id>,<id>…` with the first 10 picked (Create reads them with
`libraryByIds`), **Download** of the first 10 (as in section 6) and
**Cancel**. Create adds a link's items to the post kept from the last visit,
if any; its banner then says "Added to your last post." (or "Your last post
is full.") and **Use only these** starts a new post with just them (Start
over also keeps them).
`LibrarySheet` puts the same grid in a sheet, to pick from the library while
making or editing a post.

## 5. Reading and changing a post

`social.get({ id })` → the queue's `postView` plus:

```ts
mediaDetails: {            // mediaDetails[i] describes media[i]
  url: string;
  mediaId: Id<"media"> | null;   // null: a file we don't hold
  kind: "image" | "video" | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;    // videos
  mockup: { sourceUrl: string | null; settings: Mockup } | null;
}[];
instagramProblem: string | null; // why approval would refuse the media for Instagram
```

`social.update({ id, media?, placement?, baseMedia?, captions?, publishAt?,
note? })` → the same shape. `media` replaces the whole list (at most 10);
send `baseMedia` (the URLs the edit was made from) so an edit over a newer
version is refused. A story is exactly one 9:16 image or a 9:16 video of 3 to
60 seconds. Instagram's feed ratio (4:5 to 1.91:1) is checked at approval; an
ImageKit image outside it is padded with white at publish.

Any successful update of an `approved`, `scheduled` or `failed` post sends it
back to `waiting` (a scheduled publish is cancelled). The Studio asks first.

In the post sheet (`MediaEditor.tsx`): Open, **Put in a scene / Edit mockup**
(`MockupSheet.tsx`: the Cover tool on that picture; "Original" on a mockup
puts its screenshot back), Replace, Move, Remove, **Add pictures or videos**
(`PickSheet.tsx`: the listing's, the library, an upload) and
**Upload video**. Remove says a Studio picture or video "stays in the
Library".

## 6. Downloading

The post sheet has **Download** under the pictures (every picture and video
of the post), and the picture view has a download button for the one on
screen (`lib/studio/download.ts`). The original files are fetched (ImageKit
and R2 allow CORS from the Studio) and saved: on a phone through the share
sheet (Save to Photos), on a computer as downloads named after the post. A
file that can't be fetched opens in a new tab. This is how posts reach
networks the Studio does not publish to (LinkedIn, TikTok).

## 7. Deleting a post

`social.remove({ id })` (the post sheet's "Delete post") deletes a post of any
status for good, except while it is being published. A scheduled publish is
cancelled. What already went out stays on the networks; its files stay
stored. A deleted new-listing or award post is remembered in `socialDeleted`,
so the queueing jobs do not make it again. The connector cannot delete.

## 8. The Claude connector

`get_post` returns the post with `mediaDetails`; `update_post` follows the
same media rules as `social.update` (no `baseMedia`). `list_media` and
`find_reel` find stored files. The connector cannot draw pictures: Giorgi
makes them in the Studio, or attaches finished ones by URL.
