import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { mediaDesign } from "./lib/design";
import { vMockup } from "./lib/mockup";
import { captionWord, reelDraftStatus, reelRecipe } from "./lib/reel";
import { safetyReason, safetyResult, safetyVerdict } from "./lib/safety";

/**
 * Listing lifecycle:
 *   pending ──approve──▶ in_voting (7 days) ──close──▶ awarded | archived
 *      └──reject──▶ rejected        (admins can also unpublish → rejected)
 *   any once-public status ──owner withdraws──▶ withdrawn ──restore──▶ the status it had
 * Public pages show in_voting, awarded and archived. "withdrawn" is the
 * owner's own archive: hidden from the site, every award, vote and post kept,
 * so it can come back exactly as it was (listings.withdraw / listings.restore).
 */
export const listingStatus = v.union(
  v.literal("pending"),
  v.literal("in_voting"),
  v.literal("awarded"),
  v.literal("archived"),
  v.literal("rejected"),
  v.literal("withdrawn"),
);

/** The statuses a listing can be withdrawn from (and is restored to). */
export const withdrawableStatus = v.union(
  v.literal("pending"),
  v.literal("in_voting"),
  v.literal("awarded"),
  v.literal("archived"),
  v.literal("rejected"),
);

/** What a claim request asks for (convex/claims.ts). */
export const claimIntentValue = v.union(v.literal("claim"), v.literal("remove"));

/** What a social post is about (convex/social.ts). */
export const socialPostKind = v.union(
  v.literal("award"),
  v.literal("new_listing"),
  v.literal("call_submissions"),
  v.literal("call_jury"),
  v.literal("roundup"),
  v.literal("announcement"),
  v.literal("custom"),
);

/**
 * waiting ──approve──▶ scheduled ──publish.post──▶ sent | failed ──retry──▶ scheduled
 *    └──reject──▶ rejected
 * "approved": approved, but nothing could be published yet (no connected
 * account); retry after connecting. An "approved" row without results is
 * from before publishing existed (it may have been posted by hand): it is not
 * retried; editing sends it back to waiting. Editing or rejecting a scheduled post
 * cancels its publish job. "pending" and "skipped" are older award rows;
 * they read as waiting.
 */
export const socialPostStatus = v.union(
  v.literal("waiting"),
  v.literal("approved"),
  v.literal("scheduled"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("rejected"),
  v.literal("pending"),
  v.literal("skipped"),
);

/** Where a post goes (convex/publish.ts). */
export const socialNetwork = v.union(v.literal("facebook"), v.literal("instagram"), v.literal("threads"), v.literal("linkedin"));

/** A connected account's kind (socialAccounts): Meta covers the Facebook Page and its Instagram. */
export const accountNetwork = v.union(v.literal("meta"), v.literal("threads"), v.literal("linkedin"));

/** One media item of a post; `networks` limits it to some networks (absent = everywhere). */
export const socialMediaItem = v.object({
  kind: v.union(v.literal("image"), v.literal("video")),
  url: v.string(),
  // What it is: "screenshot", "graphic", "voiceover", ...
  role: v.optional(v.string()),
  networks: v.optional(v.array(socialNetwork)),
});

/**
 * Where a post appears: the feed (absent = feed) or as a story. A story is
 * exactly one 9:16 image or video and goes to Instagram and the Facebook Page
 * only (Threads and LinkedIn have no stories API; they are skipped).
 */
export const socialPlacement = v.union(v.literal("feed"), v.literal("story"));

/** How publishing a post went on one network. */
export const publishResult = v.object({
  network: socialNetwork,
  status: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
  remoteId: v.optional(v.string()),
  url: v.optional(v.string()),
  error: v.optional(v.string()),
  note: v.optional(v.string()),
  at: v.number(),
});

/** Why an email went out (emailLog). */
export const emailKind = v.union(
  v.literal("award"),
  v.literal("featured"),
  v.literal("outreach"),
  v.literal("broadcast"),
  v.literal("custom"),
  v.literal("voting"), // contestant: the site is live in voting (votingEmails.ts)
  v.literal("results"), // contestant: jury scores and reviews at close
  v.literal("juryReminder"), // juror: sites closing within 24 h they haven't scored
  v.literal("lowVotes"), // admins: sites closing short of jury votes
  v.literal("submission"), // submitter: "we got your project" (quickSubmit.ts)
);

/**
 * What the MCP connector asked to do that reaches people outside the system
 * (convex/pendingActions.ts). Claude can only ask; an admin approves it in
 * the admin or the Studio, signed in with Clerk.
 */
export const pendingActionKind = v.union(
  v.literal("send_email"),
  v.literal("send_broadcast"),
  v.literal("publish_post"), // approve_post and publish_post
  v.literal("retry_post"),
);
export const pendingActionStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("expired"),
);

export const creatorTier = v.union(v.literal("solo"), v.literal("agency"));
export const region = v.union(v.literal("georgia"), v.literal("global"));
/**
 * Award tiers, lowest to highest: HM, SOTD, SOTM, SOTY. BSC (Best Solo
 * Creation) is a side award for solo makers, outside the hierarchy. F100
 * ("First 100") is the honorary badge an admin gives to the first hundred
 * sites; its award `period` is the member number, "001" to "100".
 */
export const award = v.union(
  v.literal("HM"),
  v.literal("SOTD"),
  v.literal("SOTM"),
  v.literal("SOTY"),
  v.literal("BSC"),
  v.literal("F100"),
);

/** Pillar scores sent by clients and returned by queries. */
export const pillars = v.object({
  design: v.number(),
  usability: v.number(),
  creativity: v.number(),
  content: v.number(),
});

/**
 * Pillar scores as stored. Rows written before the Content pillar have
 * `code`; migrations.backfillAwardsData moves it to `content`. Read them with
 * readPillars() (lib/scoring.ts). Once every deployment has run the
 * migration, `code` can be dropped and `content` made required.
 */
export const storedPillars = v.object({
  design: v.number(),
  usability: v.number(),
  creativity: v.number(),
  content: v.optional(v.number()),
  code: v.optional(v.number()),
});

/** Every award decision and admin action, for the audit log. */
export const auditKind = v.union(
  v.literal("batch_closed"), // a listing's voting closed: score, eligibility, awards, queue
  v.literal("granted"), // an award was given (automatic or by an admin)
  v.literal("revoked"), // an admin revoked an award
  v.literal("empty_day"), // no Site of the Day: the queue was empty
  v.literal("round_opened"),
  v.literal("round_decided"),
  v.literal("team_site"), // an admin marked or unmarked a Shemoqmedi team site
  v.literal("queue_removed"), // an admin took a site out of the SOTD queue
  v.literal("settings"), // award settings changed
  v.literal("unclaimed"), // an admin took a listing or jury profile away from its owner (claimLinks.unclaim)
  v.literal("owner_assigned"), // an admin made an account a listing's owner (claimLinks.setListingOwner)
  v.literal("juror_activated"), // an admin made a juror claimed without an email match public (claimLinks.activateJuror)
  v.literal("listing_deleted"), // an admin deleted a listing; its earlier audit rows lose their link
);

/** A screenshot or video: Convex storage file or ImageKit `media` row (see lib/media.ts). */
const mediaId = v.union(v.id("_storage"), v.id("media"));

/**
 * A position on a juror's profile, LinkedIn style. Dates are a start month/year
 * and an end month/year, or `current` for a role they still hold; the month is
 * optional (year-only). `period` is the older free-text date ("2019 – present"),
 * kept for entries saved before dates existed and dropped once a start year is set.
 */
export const juryExperience = v.object({
  title: v.string(), // "Art director"
  organization: v.string(), // "Studio X"
  organizationUrl: v.optional(v.string()),
  location: v.optional(v.string()),
  startYear: v.optional(v.number()),
  startMonth: v.optional(v.number()), // 1–12
  endYear: v.optional(v.number()),
  endMonth: v.optional(v.number()), // 1–12
  current: v.optional(v.boolean()), // still in this role: no end date
  description: v.optional(v.string()), // LIMITS.juryExperienceDescription
  period: v.optional(v.string()), // legacy "2019 – present"
});

/** A school on a juror's profile. */
export const juryEducation = v.object({
  school: v.string(),
  degree: v.optional(v.string()), // "MA"
  field: v.optional(v.string()), // "Interaction design"
  startYear: v.optional(v.number()),
  endYear: v.optional(v.number()), // or expected
});

/** A notable piece of a juror's work, shown on their jury page. */
export const juryWork = v.object({
  title: v.string(),
  url: v.optional(v.string()),
  year: v.optional(v.string()),
  description: v.optional(v.string()),
});

/** Jury panels (lib/taxonomy.ts JURY_CATEGORIES has the display names). */
export const juryCategory = v.union(
  v.literal("design"),
  v.literal("product"),
  v.literal("brand"),
  v.literal("motion"),
  v.literal("engineering"),
  v.literal("accessibility"),
  v.literal("growth"),
  v.literal("venture"),
  v.literal("academic"),
);

/**
 * The text a listing's agent-desk draft (and a revision) can carry: the
 * descriptive copy only. Media, slug, URL, status, scores and link settings
 * stay with Giorgi.
 */
export const listingCopy = v.object({
  title: v.optional(v.string()),
  tagline: v.optional(v.string()),
  writeup: v.optional(v.string()),
  categories: v.optional(v.array(v.string())),
  technologies: v.optional(v.array(v.string())),
  region: v.optional(region),
  creatorTier: v.optional(creatorTier),
  creditName: v.optional(v.string()),
  creditUrl: v.optional(v.string()),
});

/** A brief on the agent desk (convex/editorial.ts). */
export const briefStatus = v.union(
  v.literal("queued"), // handed to the agent, waiting for a draft (or sent back with feedback)
  v.literal("drafted"), // the agent submitted a draft: waiting for Giorgi
  v.literal("approved"), // applied to the listing (or, for a new site, ready for its media)
  v.literal("cancelled"),
);

const nullableNumber = v.union(v.number(), v.null());

/** One Lighthouse run (mobile or desktop), trimmed to what the jury reads. */
export const auditReport = v.object({
  // Category scores 0-100 (null when Lighthouse could not score one).
  scores: v.object({
    performance: nullableNumber,
    accessibility: nullableNumber,
    bestPractices: nullableNumber,
    seo: nullableNumber,
  }),
  // Lab metrics from this run: ms, except cls (unitless).
  lab: v.object({
    fcp: nullableNumber,
    lcp: nullableNumber,
    tbt: nullableNumber,
    cls: nullableNumber,
    speedIndex: nullableNumber,
    ttfb: nullableNumber,
  }),
  // Real-user data (Chrome UX Report), 75th percentile; null for sites without enough traffic.
  field: v.union(
    v.null(),
    v.object({
      category: v.string(), // FAST | AVERAGE | SLOW
      lcp: nullableNumber,
      cls: nullableNumber,
      inp: nullableNumber,
      fcp: nullableNumber,
      ttfb: nullableNumber,
    }),
  ),
  pageBytes: nullableNumber,
  requests: nullableNumber,
  // Biggest load-time savings Lighthouse suggests.
  opportunities: v.array(v.object({ title: v.string(), savingsMs: v.number() })),
  // Failed checks, grouped by category.
  issues: v.array(
    v.object({
      category: v.union(v.literal("accessibility"), v.literal("best-practices"), v.literal("seo")),
      title: v.string(),
    }),
  ),
  // How the page looked at the end of the load (JPEG data URL), if Lighthouse sent one.
  screenshot: v.optional(v.string()),
  lighthouseVersion: v.string(),
});

/** Team guides: which part of the work a guide is about. */
export const guideArea = v.union(
  v.literal("networking"),
  v.literal("social"),
  v.literal("listings"),
  v.literal("jury"),
  v.literal("operations"),
);
/** Team tasks: where a task is on the board. */
export const taskStatus = v.union(v.literal("todo"), v.literal("in_progress"), v.literal("review"), v.literal("done"));
/** Team tasks: how urgent it is. */
export const taskPriority = v.union(v.literal("low"), v.literal("normal"), v.literal("high"), v.literal("urgent"));
/** Team members: what they do (a label for the board). */
export const memberRole = v.union(v.literal("owner"), v.literal("developer"), v.literal("ops"));

/** Team guides: who a guide is for. */
export const guideRole = v.union(v.literal("everyone"), v.literal("owner"), v.literal("developer"), v.literal("ops"));

export default defineSchema({
  // Files uploaded to ImageKit (convex/media.ts). WebP screenshots and
  // MP4/WebM previews under /listings/<slug>/ with SEO-friendly names.
  media: defineTable({
    // ImageKit (screenshots, older videos): fileId = ImageKit file id.
    // R2 (videos, store "r2"): fileId = object key listings/<slug>/<name>.mp4.
    store: v.optional(v.literal("r2")),
    fileId: v.string(),
    url: v.string(), // public URL at upload time (R2 rows are re-read from R2_PUBLIC_URL)
    filePath: v.string(),
    kind: v.union(v.literal("image"), v.literal("video")),
    contentType: v.string(),
    size: v.number(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    // Videos: length in seconds, as the browser measured it (a story video is 3 to 60 s).
    durationSec: v.optional(v.number()),
    // Social graphics: what it was rendered from (convex/lib/design.ts), so a post's graphic can be edited and rendered again.
    design: v.optional(mediaDesign),
    // Mockup covers (admin Cover tool): the original screenshot this image was
    // made from, and how, so it can be edited again or put back. The original
    // stays stored while a mockup points at it (lib/media.ts deleteMediaMany).
    mockupOf: v.optional(mediaId),
    mockup: v.optional(vMockup),
    uploadedBy: v.optional(v.id("users")), // empty for server-side uploads (importer, migration)
    invalid: v.optional(v.boolean()), // failed the server-side check; not shown
    createdAt: v.number(),
  })
    .index("by_fileId", ["fileId"])
    // Sizes (and video lengths) by URL, for Instagram's aspect-ratio rule and stories (social.withSizes).
    .index("by_url", ["url"])
    .index("by_uploadedBy", ["uploadedBy"])
    .index("by_mockupOf", ["mockupOf"]),

  // Created and kept in sync by the Clerk webhook (http.ts → users.upsertFromClerk).
  users: defineTable({
    externalId: v.string(), // Clerk user id (identity.subject)
    name: v.string(),
    email: v.string(),
    profilePicture: v.optional(v.string()),
    // Clerk's has_image: false while profilePicture is Clerk's generated
    // default avatar. Jurors without a real photo get a grey placeholder.
    hasImage: v.optional(v.boolean()),
    // The picture the site shows for them (creator cards, profile, account),
    // chosen by them (users.setMyAvatar): "01"…"24" = that Shemoqmedi avatar,
    // instead of their photo. "photo" or unset = their own photo when they have
    // one, else a Shemoqmedi avatar picked from their profile address. Jury
    // photos are separate and unaffected.
    avatar: v.optional(v.string()),
    // Platform role, managed in Convex (never overwritten by Clerk data).
    role: v.optional(v.union(v.literal("admin"), v.literal("super_admin"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("byExternalId", ["externalId"])
    .index("byEmail", ["email"]),

  // A person or studio credited on listings. /creators/<slug>
  creators: defineTable({
    slug: v.string(),
    name: v.string(),
    tier: creatorTier,
    region,
    location: v.optional(v.string()), // e.g. "Tbilisi, GE"
    website: v.optional(v.string()),
    // Profile links (Dribbble, Behance, LinkedIn, X, ...), up to LIMITS.creatorLinks.
    links: v.optional(v.array(v.string())),
    bio: v.optional(v.string()),
    // Public "get in touch" address, shown on the profile only when the owner
    // (or an admin) sets one. Not the private contactEmail below.
    publicEmail: v.optional(v.string()),
    isClaimed: v.boolean(),
    claimedBy: v.optional(v.id("users")),
    // Private, admin-only: where award and "you're featured" emails go while
    // nobody has claimed the studio (an owner's own email wins once claimed).
    // Never returned by public queries.
    contactEmail: v.optional(v.string()),
    // Handles used to tag the studio in social posts ("@studio", no URL).
    socials: v.optional(
      v.object({
        instagram: v.optional(v.string()),
        facebook: v.optional(v.string()),
        linkedin: v.optional(v.string()),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_claimedBy", ["claimedBy"])
    .index("by_contactEmail", ["contactEmail"]),

  // A website in the showcase. /sites/<slug>
  listings: defineTable({
    // Verified owner: set when a claim link or claim request is approved, or
    // when an admin approves a submission and gives ownership to its
    // submitter. Older submissions set it at submit time. Absent: unowned.
    ownerId: v.optional(v.id("users")),
    // Who sent the submission in. Recorded at submit, before anyone has checked
    // the site is theirs: it lets them see and withdraw their own pending
    // submission (listings.myListings / withdraw), and keeps them from voting
    // on or judging it, but grants no ownership, no claim and no followed link.
    // Absent on admin imports and on submissions from before it existed.
    submittedBy: v.optional(v.id("users")),
    creatorId: v.optional(v.id("creators")),
    source: v.union(v.literal("submission"), v.literal("import"), v.literal("seed")),
    submissionTier: v.union(v.literal("standard"), v.literal("express")),

    slug: v.string(),
    // Slugs this listing used before (newest last, at most 10). The site
    // 308-redirects /sites/<old> to the current slug (listings.resolveSlug),
    // so no other listing may take one of them.
    previousSlugs: v.optional(v.array(v.string())),
    title: v.string(),
    tagline: v.string(),
    juryNote: v.optional(v.string()), // short public review by the jury (LIMITS.juryNote)
    // "About this site": the editorial write-up (LIMITS.writeup), paragraphs
    // separated by a blank line. Written on the agent desk or by an admin.
    writeup: v.optional(v.string()),
    url: v.string(), // normalized live URL
    category: v.string(), // primary CATEGORIES slug (= categories[0])
    // Every CATEGORIES slug, primary first. Absent on older rows: read it with
    // listingCategories(), which falls back to [category].
    categories: v.optional(v.array(v.string())),
    technologies: v.array(v.string()), // TECHNOLOGIES names
    region,
    creatorTier,
    creditName: v.string(),
    creditUrl: v.optional(v.string()),

    // Each is a Convex storage file (older uploads) or a `media` row (ImageKit).
    coverId: mediaId, // first screenshot (16:9, or a full page that scrolls)
    galleryIds: v.optional(v.array(mediaId)), // up to LIMITS.gallery more screenshots
    videoId: v.optional(mediaId), // short muted preview

    status: listingStatus,
    reviewNote: v.optional(v.string()),
    reviewedBy: v.optional(v.id("users")),
    reviewedAt: v.optional(v.number()),
    publishedAt: v.optional(v.number()), // voting window start
    votingEndsAt: v.optional(v.number()), // publishedAt + 7 days (+7 more if extended)
    // Set when the window was extended because fewer than LIMITS.juryMinEvaluations
    // jurors had evaluated the site: every site gets up to 14 days for its jury.
    votingExtendedAt: v.optional(v.number()),

    // Scores. Community totals are running sums so reads stay O(1).
    editorialScores: v.optional(storedPillars),
    communityTotals: storedPillars,
    communityVotesCount: v.number(),
    editorialAverage: v.optional(v.number()),
    communityAverage: v.optional(v.number()),
    finalScore: v.optional(v.number()),
    // Active award tiers, kept in sync with the `awards` table (lib/awards.ts
    // syncListingAwards). The table is the record; this is for fast reads.
    awards: v.array(award),
    awardedAt: v.optional(v.number()),
    // Jury votes counted in editorialScores (eligibility needs config.minVotes).
    juryVotes: v.optional(v.number()),
    // Weekly batch (the Monday it was approved, Tbilisi): judged the week after.
    batchWeek: v.optional(v.string()),
    // In the Site of the Day queue since this time (set when voting closes
    // with an eligible score of config.sotdMin or more). Cleared when it wins
    // or an admin takes it out.
    sotdQueuedAt: v.optional(v.number()),
    // Built by the Shemoqmedi team: shown as such and never eligible for awards.
    byTeam: v.optional(v.boolean()),
    // "example.com/path": protocol, www and trailing slash stripped. One
    // active listing per domain key (lib/domains.ts).
    domainKey: v.optional(v.string()),
    // A significant redesign resubmitted as a new entry: the earlier listing.
    redesignOf: v.optional(v.id("listings")),

    // Unclaimed = admin-created and not yet owned (ownerId empty). Claiming
    // (claimLinks.claim, or an approved claim request) sets ownerId.
    isClaimed: v.boolean(),
    // Legacy plaintext claim link tokens. Links now live hashed in the
    // claimLinks table; migrations:hashClaimTokens moves these over and
    // clears them. Read only as a fallback until that has run.
    claimToken: v.optional(v.string()),
    claimTokenUsed: v.optional(v.string()),
    // Pre-created for an invited juror: claiming the juror's link claims this too.
    jurorId: v.optional(v.id("jurors")),
    isStartup: v.optional(v.boolean()), // shown in the Startups collection
    // Outbound links are rel="nofollow" until claimed. Absent: follows isClaimed;
    // an admin can set it explicitly either way.
    isDoFollow: v.optional(v.boolean()),
    // Position in the home page's featured header (1 = first), chosen by an
    // admin on /featured. Absent: not featured.
    featuredRank: v.optional(v.number()),
    // Place in the two big cards right under the home header (1 = left,
    // 2 = right), chosen on /featured. Absent: those cards pick automatically.
    showcaseRank: v.optional(v.number()),

    // Status "withdrawn": the status it had when the owner withdrew it (restore
    // returns it there) and when.
    withdrawnFrom: v.optional(withdrawableStatus),
    withdrawnAt: v.optional(v.number()),

    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_url", ["url"])
    .index("by_owner", ["ownerId"])
    .index("by_submittedBy", ["submittedBy"])
    .index("by_creator", ["creatorId"])
    .index("by_status", ["status", "createdAt"])
    .index("by_status_published", ["status", "publishedAt"])
    .index("by_claimToken", ["claimToken"])
    .index("by_claimTokenUsed", ["claimTokenUsed"])
    .index("by_juror", ["jurorId"])
    .index("by_status_votingEndsAt", ["status", "votingEndsAt"])
    .index("by_domainKey", ["domainKey"])
    .index("by_sotdQueue", ["sotdQueuedAt"])
    .index("by_redesignOf", ["redesignOf"]),

  // One community vote per user per listing, during the voting window.
  votes: defineTable({
    listingId: v.id("listings"),
    userId: v.id("users"),
    scores: storedPillars,
    createdAt: v.number(),
  })
    .index("by_listing_user", ["listingId", "userId"])
    .index("by_listing", ["listingId"])
    .index("by_user", ["userId"]),

  // Jury members. An admin pre-creates the profile (status "unclaimed", no
  // userId) and shares its claim link; claiming binds it to the user's
  // account. Unclaimed profiles are never public. Rows without a status were
  // created by the older email-invite flow and are claimed. `active: false`
  // takes someone off the jury but keeps their evaluations. Photo: the
  // user's Clerk image if they have one, else the admin-uploaded avatar,
  // else a grey placeholder.
  jurors: defineTable({
    userId: v.optional(v.id("users")),
    status: v.optional(v.union(v.literal("unclaimed"), v.literal("claimed"))),
    slug: v.string(), // /jury/<slug>
    name: v.string(),
    title: v.string(), // "Creative director at Studio X"
    category: v.optional(juryCategory),
    location: v.optional(v.string()),
    website: v.optional(v.string()), // personal site; no link shown when empty
    linkedinUrl: v.optional(v.string()),
    bio: v.optional(v.string()),
    experience: v.optional(v.array(juryExperience)), // newest first, up to LIMITS.juryExperience
    education: v.optional(v.array(juryEducation)), // newest first, up to LIMITS.juryEducation
    work: v.optional(v.array(juryWork)), // up to LIMITS.juryWork
    avatarId: v.optional(mediaId), // admin-uploaded (ImageKit)
    email: v.optional(v.string()), // private: for emailing the claim link
    isFounding: v.optional(v.boolean()), // "Founding Jury" badge
    // CATEGORIES slugs the juror wants in their digest of new submissions.
    interests: v.optional(v.array(v.string())),
    lastDigestAt: v.optional(v.number()),
    // Legacy plaintext claim tokens (see listings.claimToken).
    claimToken: v.optional(v.string()),
    claimTokenUsed: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    // Claimed by an account whose email could not be checked against the
    // invitation (no email on the profile): stays off the public jury
    // (active false) until an admin activates it.
    claimPending: v.optional(v.boolean()),
    active: v.boolean(),
    joinedAt: v.number(), // created (unclaimed) or joined
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_slug", ["slug"])
    .index("by_active", ["active", "joinedAt"])
    .index("by_claimToken", ["claimToken"])
    .index("by_claimTokenUsed", ["claimTokenUsed"]),

  // Secret claim links (claimLinks.ts). Only the SHA-256 of the token is
  // stored: the raw link is shown to the admin (or put in an email) once,
  // when it is minted. A target can have several open links (each email or
  // copy mints one); claiming uses one and revokes the rest, "New link"
  // revokes them all. Links expire CLAIM_LINK_TTL (14 days) after minting.
  claimLinks: defineTable({
    tokenHash: v.string(), // sha256 hex of the 64-hex token
    jurorId: v.optional(v.id("jurors")), // exactly one of jurorId / listingId
    listingId: v.optional(v.id("listings")),
    // Lowercased address the link was emailed to (studio emails). A juror
    // link is bound to the juror's own email instead, read at claim time.
    email: v.optional(v.string()),
    createdBy: v.optional(v.id("users")), // admin; absent for server-side senders
    createdAt: v.number(),
    expiresAt: v.number(),
    usedBy: v.optional(v.id("users")),
    usedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_juror", ["jurorId"])
    .index("by_listing", ["listingId"]),

  // Legacy: email invitations from before pre-created profiles and claim
  // links. Nothing writes here any more; kept so existing rows stay valid.
  juryInvites: defineTable({
    email: v.string(), // lowercased; the account that accepts must use it
    name: v.string(),
    note: v.optional(v.string()), // personal line from the admin, in the email
    tokenHash: v.string(),
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("revoked")),
    invitedBy: v.id("users"),
    expiresAt: v.number(),
    sentAt: v.optional(v.number()),
    sendError: v.optional(v.string()),
    acceptedBy: v.optional(v.id("users")),
    acceptedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_email", ["email"])
    .index("by_created", ["createdAt"]),

  // One evaluation per juror per listing, editable while voting is open. The
  // listing's editorialScores is the per-pillar average of these.
  juryEvaluations: defineTable({
    listingId: v.id("listings"),
    jurorId: v.id("jurors"),
    scores: storedPillars,
    comment: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_listing", ["listingId"])
    .index("by_juror", ["jurorId"])
    .index("by_listing_juror", ["listingId", "jurorId"]),

  // One row per award given. The public award page is /awards/<slug>; the
  // badge image is served per award, so a badge exists only for a real award.
  awards: defineTable({
    listingId: v.id("listings"),
    tier: award,
    // What it was won for: SOTD a day "2026-11-12", SOTM a month "2026-11",
    // SOTY a year "2026", HM/BSC the batch week "2026-11-02" (or a day when
    // granted by hand).
    period: v.string(),
    date: v.string(), // the Tbilisi day it was announced, "2026-11-12"
    score: v.union(v.number(), v.null()), // final score it was won with
    slug: v.string(), // "floema-sotd-2026-11-12"
    status: v.union(v.literal("active"), v.literal("revoked")),
    source: v.union(v.literal("auto"), v.literal("manual")),
    grantedBy: v.optional(v.id("users")),
    reason: v.optional(v.string()), // required for manual grants
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("users")),
    revokeReason: v.optional(v.string()),
    notifiedAt: v.optional(v.number()), // winner email sent
    createdAt: v.number(),
  })
    .index("by_listing", ["listingId", "createdAt"])
    .index("by_tier_period", ["tier", "period"])
    .index("by_tier_date", ["tier", "date"])
    .index("by_slug", ["slug"])
    .index("by_created", ["createdAt"]),

  // Every award decision: inputs, scores and the outcome. Never edited.
  awardAudit: defineTable({
    kind: auditKind,
    tier: v.optional(award),
    period: v.optional(v.string()),
    listingId: v.optional(v.id("listings")),
    awardId: v.optional(v.id("awards")),
    roundId: v.optional(v.id("rounds")),
    actorId: v.optional(v.id("users")), // admin; absent for scheduled jobs
    reason: v.optional(v.string()),
    // Scores, candidates, thresholds, etc. at decision time.
    details: v.any(),
    createdAt: v.number(),
  })
    .index("by_created", ["createdAt"])
    .index("by_kind_period", ["kind", "period"])
    .index("by_listing", ["listingId", "createdAt"]),

  // Site of the Month / Year jury rounds. Candidates are fixed when it opens.
  rounds: defineTable({
    kind: v.union(v.literal("SOTM"), v.literal("SOTY")),
    period: v.string(), // "2026-11" or "2026"
    candidates: v.array(v.id("listings")),
    opensAt: v.number(),
    closesAt: v.number(), // votes accepted until then
    announceAt: v.number(),
    status: v.union(v.literal("open"), v.literal("announced")),
    winnerId: v.optional(v.id("listings")),
    /** Why the round was not held (too few Site of the Day winners that month). */
    skippedReason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_kind_period", ["kind", "period"])
    .index("by_status", ["status", "announceAt"]),

  // A juror's score for one candidate in a round (same pillars and weights).
  roundVotes: defineTable({
    roundId: v.id("rounds"),
    listingId: v.id("listings"),
    jurorId: v.id("jurors"),
    scores: pillars,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_round", ["roundId"])
    .index("by_round_listing", ["roundId", "listingId"])
    .index("by_round_juror_listing", ["roundId", "jurorId", "listingId"])
    .index("by_listing_juror", ["listingId", "jurorId"]),

  // Conflict of interest: the juror built the site or it belongs to their
  // company. Declared by the juror or set by an admin; blocks their votes on it.
  conflicts: defineTable({
    jurorId: v.id("jurors"),
    listingId: v.id("listings"),
    reason: v.string(),
    declaredBy: v.union(v.literal("juror"), v.literal("admin")),
    createdAt: v.number(),
  })
    .index("by_juror_listing", ["jurorId", "listingId"])
    .index("by_listing", ["listingId"]),

  // Admin-editable settings (lib/config.ts). One row per key.
  settings: defineTable({
    key: v.literal("awards"),
    awards: v.optional(
      v.object({
        minVotes: v.optional(v.number()),
        honorableMentionMin: v.optional(v.number()),
        sotdMin: v.optional(v.number()),
        bscMin: v.optional(v.number()),
        announceTime: v.optional(v.string()),
        monthlyRoundDays: v.optional(v.number()),
        sotmMinWinners: v.optional(v.number()),
        yearlyRoundDays: v.optional(v.number()),
        yearlyAnnounceDate: v.optional(v.string()),
        resubmitMonths: v.optional(v.number()),
        digestTime: v.optional(v.string()),
      }),
    ),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // The social desk (convex/social.ts): posts the database queues by itself
  // (awards, new listings, weekly calls, the Sunday roundup) or an admin
  // creates in chat. Claude writes the captions through the MCP connector and
  // an admin approves them; Postiz publishes. "pending"/"skipped" are older
  // award rows from before the desk and read as "waiting".
  socialPosts: defineTable({
    kind: v.optional(socialPostKind), // absent on older rows: "award"
    awardId: v.optional(v.id("awards")),
    listingId: v.optional(v.id("listings")),
    status: socialPostStatus,
    // What the post is about, as plain data for Claude (see social.ts factsFor*).
    facts: v.optional(v.any()),
    captions: v.optional(
      v.object({
        facebook: v.optional(v.string()),
        instagram: v.optional(v.string()),
        linkedin: v.optional(v.string()),
        threads: v.optional(v.string()),
      }),
    ),
    media: v.optional(v.array(socialMediaItem)),
    placement: v.optional(socialPlacement), // absent = feed
    scheduledFor: v.optional(v.number()), // publish time; absent = as soon as approved
    // The scheduled publish.post job while the post is "scheduled".
    publishJobId: v.optional(v.id("_scheduled_functions")),
    // The run number of the latest scheduled publish.post: only that run may
    // claim the post (a cancelled run that was already running can't).
    publishRun: v.optional(v.number()),
    // A publish run holds the post until then (no edits, no second run).
    publishingUntil: v.optional(v.number()),
    // One entry per network that was tried (latest attempt).
    results: v.optional(v.array(publishResult)),
    approvedAt: v.optional(v.number()),
    approvedBy: v.optional(v.id("users")),
    postizIds: v.optional(v.array(v.string())),
    note: v.optional(v.string()), // why it was rejected, or anything to remember
    // Older award rows (before the desk): the announcement as one text.
    payload: v.optional(
      v.object({
        text: v.string(),
        url: v.string(),
        screenshotUrl: v.union(v.string(), v.null()),
        studioName: v.string(),
        studioTag: v.union(v.string(), v.null()),
      }),
    ),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
  })
    .index("by_award", ["awardId"])
    .index("by_listing_kind", ["listingId", "kind"])
    .index("by_kind", ["kind", "createdAt"])
    .index("by_status", ["status", "createdAt"]),

  // Sends and publishes the MCP connector asked for (convex/pendingActions.ts).
  // Nothing in a row has happened yet while it is pending: an admin approves
  // or rejects it in the admin (Social) or the Studio (Queue). `payload` holds
  // exactly what will go out (recipient, subject and text; audience; the
  // post's captions and media at the time of asking).
  pendingActions: defineTable({
    kind: pendingActionKind,
    payload: v.any(),
    summary: v.string(), // one line for lists and pushes
    requestedBy: v.id("users"), // the admin whose connector asked
    createdAt: v.number(),
    status: pendingActionStatus,
    decidedBy: v.optional(v.id("users")),
    decidedAt: v.optional(v.number()),
    result: v.optional(v.any()), // what executing it returned (delivery status, broadcast id, error)
  })
    .index("by_status", ["status", "createdAt"])
    .index("by_kind", ["kind", "createdAt"]),

  // Every MCP tool call (lib/mcp/server.ts logs it through mcp.logCall): which
  // tool, a short summary of its arguments with emails and tokens redacted,
  // who called it and whether it worked. Never edited.
  mcpAudit: defineTable({
    tool: v.string(),
    args: v.string(), // redacted, at most a few hundred characters
    userId: v.optional(v.id("users")),
    outcome: v.union(v.literal("ok"), v.literal("error")),
    error: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_created", ["createdAt"])
    .index("by_tool", ["tool", "createdAt"]),

  // The accounts posts are published to (convex/channels.ts), seeded from the
  // Convex env vars META_PAGE_ACCESS_TOKEN, THREADS_ACCESS_TOKEN and
  // LINKEDIN_ACCESS_TOKEN. Tokens are read by internal functions only.
  socialAccounts: defineTable({
    network: accountNetwork,
    token: v.string(),
    // sha256 of the env token this row came from ("" while its ids could not be looked up).
    seedHash: v.string(),
    issuedAt: v.number(),
    expiresAt: v.optional(v.number()),
    refreshedAt: v.optional(v.number()), // Threads: last th_refresh_token
    ids: v.object({
      pageId: v.optional(v.string()),
      pageName: v.optional(v.string()),
      igUserId: v.optional(v.string()),
      igUsername: v.optional(v.string()),
      threadsUserId: v.optional(v.string()),
      threadsUsername: v.optional(v.string()),
      personUrn: v.optional(v.string()),
      name: v.optional(v.string()),
    }),
    lastError: v.optional(v.string()),
    // LinkedIn expiry emails already sent for this token.
    warnedSoonAt: v.optional(v.number()),
    warnedExpiredAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_network", ["network"]),

  // Every email sent to studios, owners, contacts and broadcast audiences
  // (convex/emails.ts), so nobody gets the same email twice and the admin
  // can see what went out. Admin alerts are not logged.
  emailLog: defineTable({
    to: v.string(), // lowercased
    subject: v.string(),
    kind: emailKind,
    listingId: v.optional(v.id("listings")),
    creatorId: v.optional(v.id("creators")),
    postId: v.optional(v.id("socialPosts")),
    broadcastId: v.optional(v.string()),
    status: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    error: v.optional(v.string()),
    sentAt: v.number(),
  })
    .index("by_to", ["to", "sentAt"])
    .index("by_listing_kind", ["listingId", "kind"])
    .index("by_sentAt", ["sentAt"]),

  // People who unsubscribed (lowercased email). Checked before every email in
  // emailLog; the link in each email's footer adds the row (http.ts).
  emailOptOuts: defineTable({
    email: v.string(),
    createdAt: v.number(),
  }).index("by_email", ["email"]),

  // "This is mine" requests for unclaimed listings and creator profiles.
  claims: defineTable({
    targetType: v.union(v.literal("listing"), v.literal("creator")),
    listingId: v.optional(v.id("listings")),
    creatorId: v.optional(v.id("creators")),
    userId: v.id("users"),
    message: v.string(),
    proofUrl: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    // "claim" asks for ownership, "remove" asks for the listing to be taken
    // down. Older rows have no intent: read them with claimIntent()
    // (lib/listingHelpers.ts), which spots the old "Removal request: " prefix.
    intent: v.optional(claimIntentValue),
    reviewNote: v.optional(v.string()),
    reviewedBy: v.optional(v.id("users")), // the admin who approved or rejected it
    reviewedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_status", ["status", "createdAt"])
    .index("by_user", ["userId"])
    .index("by_listing", ["listingId"])
    .index("by_creator", ["creatorId"]),

  // Web push: one row per admin device and app (convex/push.ts). The same
  // phone has one row for the Studio and one for the admin, told apart by
  // origin, so a notification opens in the app it belongs to. Rows the push
  // service answers 404/410 for are deleted on the next send.
  pushSubscriptions: defineTable({
    userId: v.id("users"),
    endpoint: v.string(),
    keys: v.object({ p256dh: v.string(), auth: v.string() }),
    origin: v.string(), // e.g. https://studio.shemoqmedi.space
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
    lastOkAt: v.optional(v.number()), // last push the service accepted
  })
    .index("by_endpoint", ["endpoint"])
    .index("by_user", ["userId"]),

  // "Remind me at …" (convex/reminders.ts): a push to the admin at `at`.
  reminders: defineTable({
    userId: v.id("users"),
    text: v.string(),
    at: v.number(),
    done: v.boolean(),
    // The scheduled reminders.fire job, cancelled when the reminder is removed.
    jobId: v.optional(v.id("_scheduled_functions")),
    createdAt: v.number(),
  }).index("by_user_done_at", ["userId", "done", "at"]),

  // The Studio's reel editor (convex/reels.ts, docs/reel-editor.md): a reel's
  // whole edit as a REEL RECIPE, made in the Studio or by Claude (MCP). It is
  // rendered in the browser; the render's media row keeps the same recipe.
  //   draft     being edited
  //   ready     Claude made or changed it: waiting for Giorgi to open and render it
  //   rendered  the current recipe has a render (renderedUrl / mediaId)
  // Editing a rendered reel puts it back to draft (the last render is kept).
  // The agent desk: listings (or new sites) Giorgi hands to his AI agent over
  // MCP. The agent may only draft copy for briefs here; a draft changes the
  // listing only when Giorgi approves it (convex/editorial.ts).
  listingBriefs: defineTable({
    // The listing to rewrite. Absent: a new site, created from the approved
    // draft once Giorgi adds its screenshots (then set to the new listing).
    listingId: v.optional(v.id("listings")),
    url: v.string(), // the live site the agent studies
    note: v.optional(v.string()), // Giorgi's brief (LIMITS.briefNote)
    status: briefStatus,
    draft: v.optional(listingCopy),
    sources: v.optional(v.array(v.string())), // pages the agent looked at
    agentNote: v.optional(v.string()), // what it checked, open questions
    feedback: v.optional(v.string()), // Giorgi's note when he sent the draft back
    rounds: v.number(), // drafts submitted so far
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    draftedAt: v.optional(v.number()),
    decidedAt: v.optional(v.number()),
    decidedBy: v.optional(v.id("users")),
  })
    .index("by_status", ["status", "updatedAt"])
    .index("by_listing", ["listingId", "createdAt"]),

  // Every change to a listing's copy (agent drafts, admin edits, undos), so
  // any of them can be undone (convex/lib/revisions.ts).
  listingRevisions: defineTable({
    listingId: v.id("listings"),
    source: v.union(v.literal("agent"), v.literal("admin"), v.literal("undo")),
    before: listingCopy, // the changed fields as they were ("" for an empty one)
    after: listingCopy, // and as they became
    briefId: v.optional(v.id("listingBriefs")),
    undoneAt: v.optional(v.number()),
    actorId: v.optional(v.id("users")),
    createdAt: v.number(),
  }).index("by_listing", ["listingId", "createdAt"]),

  reelDrafts: defineTable({
    title: v.string(),
    recipe: reelRecipe,
    listingIds: v.array(v.id("listings")), // the listings its clips show, first appearance first
    status: reelDraftStatus,
    createdBy: v.union(v.literal("studio"), v.literal("claude")),
    userId: v.optional(v.id("users")),
    note: v.optional(v.string()), // Claude's note to Giorgi ("for Friday's SOTD post")
    postId: v.optional(v.id("socialPosts")), // the post it is meant for, if any
    renderedUrl: v.optional(v.string()),
    mediaId: v.optional(v.id("media")),
    renderedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_updated", ["updatedAt"])
    .index("by_status", ["status", "updatedAt"]),

  // Sound for reels on R2 (social/<folder>/…): ElevenLabs narrations (kind
  // voice, with the script and word timings for captions) and uploaded music.
  reelAudio: defineTable({
    kind: v.union(v.literal("voice"), v.literal("music")),
    key: v.string(), // R2 object key; the URL follows R2_PUBLIC_URL
    contentType: v.string(),
    size: v.number(),
    durationSec: v.optional(v.number()),
    title: v.optional(v.string()), // music: the file's name
    listingId: v.optional(v.id("listings")),
    script: v.optional(v.string()), // voice
    voice: v.optional(v.string()), // narrator name
    // Spoken timing of each word (ElevenLabs with-timestamps); absent on narrations made without it.
    words: v.optional(v.array(captionWord)),
    invalid: v.optional(v.boolean()), // failed the R2 check
    userId: v.optional(v.id("users")),
    createdAt: v.number(),
  })
    .index("by_kind", ["kind", "createdAt"])
    .index("by_key", ["key"]),

  // Per-account usage counters for lib/rateLimit.ts (key = "<action>:<userId>").
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  // Technical audit of a listing's site (Google PageSpeed Insights, which runs
  // Lighthouse): one row per listing, the latest run, replaced on each new
  // run. Admins start it from the review page; jurors read it in the Evaluate
  // tool (convex/audits.ts). Information for the jury, never part of a score.
  siteAudits: defineTable({
    listingId: v.id("listings"),
    url: v.string(),
    status: v.union(v.literal("running"), v.literal("done"), v.literal("error")),
    error: v.optional(v.string()),
    requestedAt: v.number(),
    finishedAt: v.optional(v.number()),
    mobile: v.optional(auditReport),
    desktop: v.optional(auditReport),
  }).index("by_listing", ["listingId"]),

  // Safety check of a website (convex/safety.ts, lib/safety.ts): blocklists,
  // domain age, the page read as text and rendered by Google. One row per
  // website (lib/domains.ts domainKey), shared by its submission and listing.
  safetyChecks: defineTable({
    key: v.string(),
    url: v.string(), // the address last checked
    status: v.union(v.literal("running"), v.literal("done"), v.literal("error")),
    trigger: v.union(v.literal("submission"), v.literal("listing"), v.literal("weekly"), v.literal("manual")),
    requestedAt: v.number(),
    finishedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    verdict: v.optional(safetyVerdict),
    previousVerdict: v.optional(safetyVerdict),
    reasons: v.optional(v.array(safetyReason)),
    finalUrl: v.optional(v.string()),
    pageTitle: v.optional(v.string()),
    registeredAt: v.optional(v.number()),
    lists: v.optional(safetyResult.fields.lists),
    hosts: v.optional(v.array(v.string())),
    rendered: v.optional(v.boolean()),
    screenshot: v.optional(v.string()), // data:image/… under 200 KB
  }).index("by_key", ["key"]),

  // Website submissions from the site's 30-second form (convex/quickSubmit.ts):
  // name, link and contact email, saved permanently whether or not the person
  // ever signs in. Kept apart on purpose:
  //   status        editorial progress: received → preparing → listed (an editor
  //                 made it a listing, or its creator did with the full form:
  //                 listingId) or rejected
  //   userId        the account it's linked to: set only when that account's
  //                 verified email is the submitted one (contact verified).
  //                 Not ownership of the site: claims and approval decide that.
  //   tokenHash     sha256 of a secret the submitting browser keeps: needed to
  //                 link it, and makes retries of the same submit idempotent.
  quickSubmissions: defineTable({
    name: v.string(),
    url: v.string(),
    domain: v.string(), // lib/domains.ts domainKey
    email: v.string(), // contact email, lowercased; never returned by a public query
    tokenHash: v.string(), // the submitting browser's secret
    emailTokenHash: v.optional(v.string()), // the secret in the confirmation email's link
    extraTokenHashes: v.optional(v.array(v.string())), // other browsers that resubmitted it with the same email (view + link only)
    termsAcceptedAt: v.optional(v.number()), // ticked "I agree to the Terms" and the submission guidelines
    status: v.union(v.literal("received"), v.literal("preparing"), v.literal("listed"), v.literal("rejected")),
    userId: v.optional(v.id("users")),
    linkedAt: v.optional(v.number()),
    listingId: v.optional(v.id("listings")),
    // Acquisition: no personal data.
    utmSource: v.optional(v.string()),
    utmMedium: v.optional(v.string()),
    utmCampaign: v.optional(v.string()),
    referrer: v.optional(v.string()), // host only
    device: v.optional(v.union(v.literal("mobile"), v.literal("tablet"), v.literal("desktop"))),
    inApp: v.optional(v.string()), // instagram, facebook… when opened in an app's browser
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status", "createdAt"])
    .index("by_domain", ["domain"])
    .index("by_email", ["email"])
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"])
    .index("by_listing", ["listingId"]),

  // Daily counts of the submission funnel (quickSubmit.ts), by acquisition source. No personal data.
  funnelCounts: defineTable({
    day: v.string(), // Tbilisi day, "2026-11-26"
    event: v.string(),
    source: v.string(), // utm_source, in-app browser or "direct"
    count: v.number(),
  }).index("by_day_event", ["day", "event", "source"]),

  // Team guides (convex/guides.ts): how-tos the owner writes for the team in
  // the admin (/guides), editable without a deploy. Admin-only. The MDX docs
  // site (content/docs) is for how the platform works; guides are for daily
  // work: what to send, where to click.
  guides: defineTable({
    slug: v.string(), // stable key: URL /guides/<slug>, starter guides, image folder
    title: v.string(),
    summary: v.optional(v.string()), // one line: when to use it
    area: guideArea,
    roles: v.array(guideRole), // who it is for (a label; every admin can read every guide)
    status: v.union(v.literal("draft"), v.literal("ready")),
    createdBy: v.optional(v.id("users")),
    updatedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_updated", ["updatedAt"]),

  // One section of a guide, in `position` order: a heading, text and screenshots.
  // "template" sections are copy-ready messages (a Copy button in the admin).
  guideSections: defineTable({
    guideId: v.id("guides"),
    position: v.number(),
    kind: v.union(v.literal("steps"), v.literal("template")),
    heading: v.string(),
    body: v.string(), // plain text: blank line = paragraph, "- " bullets, "1. " steps, URLs link
    language: v.optional(v.union(v.literal("ka"), v.literal("en"))), // templates: the message's language
    images: v.array(v.object({ mediaId: v.id("media"), caption: v.optional(v.string()) })),
    updatedAt: v.number(),
  }).index("by_guide_position", ["guideId", "position"]),

  // Team tasks (convex/tasks.ts): a Jira-style board the owner runs in the
  // admin (/tasks); the team sees theirs on the docs. Admin-only.
  //
  // People on the team, by name. `email` ties a member to their account, so
  // the docs can show "My tasks" to the person signed in.
  teamMembers: defineTable({
    name: v.string(),
    role: memberRole,
    email: v.optional(v.string()), // lowercased
    active: v.boolean(),
    createdAt: v.number(),
  }).index("by_email", ["email"]),

  // One task: SHQ-<number>, assigned to team members, optionally following a guide.
  tasks: defineTable({
    number: v.number(),
    title: v.string(),
    description: v.string(), // the guide text format (lib/guideText.ts)
    status: taskStatus,
    priority: taskPriority,
    assigneeIds: v.array(v.id("teamMembers")),
    guideId: v.optional(v.id("guides")), // the how-to to follow
    dueDate: v.optional(v.string()), // "2026-12-01", Tbilisi day
    checklist: v.array(v.object({ id: v.string(), text: v.string(), done: v.boolean() })),
    createdBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_number", ["number"])
    .index("by_status", ["status", "updatedAt"])
    .index("by_guide", ["guideId"]),

  taskComments: defineTable({
    taskId: v.id("tasks"),
    authorId: v.id("users"),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_task", ["taskId", "createdAt"]),
});
