// Award emails and the social posting job, run by the scheduler right after
// an award is given (lib/awards.ts grantAward) or a day/round has no winner.
// Each also pushes a short copy to the admins' devices (push.ts).
//
//   Winner email: to the site's verified owner (or the person who claimed
//   its creator profile), with the badge and its embed code; for a site
//   nobody has claimed yet, to the creator's private contact email with the
//   listing's claim link.
//
//   Social post: queued for the social desk (social.ts), where Claude writes
//   the captions through the MCP connector and an admin approves them.

import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { mediaUrl } from "./lib/media";
import { TIER_NAMES } from "./lib/awards";
import { emailHtml, escapeHtml, sendEmail } from "./lib/email";
import { siteUrl } from "./seo";
import { deliver, type Message } from "./emails";
import { verdictSections, verdictText } from "./votingEmails";
import { newClaimToken } from "./claimLinks";
import { pushAdmins } from "./push";
import { adminUrl, studioPostUrl } from "../lib/hosts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-12" → "12 Nov 2026". */
export function formatDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/**
 * Embed code for a badge: the image links to the award page (a followed
 * link, no nofollow). "tag" is the horizontal strip (its width follows its
 * text, so only the height is set); "seal" the round one; "spine" the tall
 * tab (60 x 200). All in the award's own colours. The site's /account/badges
 * page builds the same code with more options (shemoqmedi/lib/badgeInfo.ts
 * embedCode), including pinning it to the window.
 */
export function embedCode(slug: string, label: string, shape: "tag" | "seal" | "spine" = "tag") {
  const base = siteUrl();
  const img =
    shape === "seal"
      ? `<img src="${base}/badge/${slug}?shape=seal" alt="${label} — Shemoqmedi" width="128" height="128" loading="lazy" style="display:block">`
      : shape === "spine"
        ? `<img src="${base}/badge/${slug}?shape=spine" alt="${label} — Shemoqmedi" width="60" height="200" loading="lazy" style="display:block">`
        : `<img src="${base}/badge/${slug}" alt="${label} — Shemoqmedi" height="56" loading="lazy" style="display:block">`;
  return `<a href="${base}/awards/${slug}" target="_blank" rel="noopener" title="${label} on Shemoqmedi">${img}</a>`;
}

/** "@handle" from an X or Instagram profile link, else null. */
export function studioTag(links: string[] | undefined) {
  for (const link of links ?? []) {
    const m = /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|instagram\.com)\/([A-Za-z0-9_.]{1,30})\/?$/i.exec(link);
    if (m) return `@${m[1]}`;
  }
  return null;
}

/** Everything the announcement needs, read in one query. */
export const announcement = internalQuery({
  args: { awardId: v.id("awards") },
  returns: v.any(),
  handler: async (ctx, { awardId }) => {
    const award = await ctx.db.get(awardId);
    if (!award || award.status !== "active") return null;
    const listing = await ctx.db.get(award.listingId);
    if (!listing) return null;
    const creator = listing.creatorId ? await ctx.db.get(listing.creatorId) : null;
    const ownerId = listing.ownerId ?? creator?.claimedBy;
    const owner = ownerId ? await ctx.db.get(ownerId) : null;
    return {
      award,
      listing: { slug: listing.slug, title: listing.title, creditName: listing.creditName },
      coverUrl: await mediaUrl(ctx, listing.coverId),
      tag: studioTag(creator?.links),
      owner: owner ? { name: owner.name, email: owner.email } : null,
    };
  },
});

export const markNotified = internalMutation({
  args: { awardId: v.id("awards") },
  returns: v.null(),
  handler: async (ctx, { awardId }) => {
    await ctx.db.patch(awardId, { notifiedAt: Date.now() });
    return null;
  },
});

/**
 * Winner email + social post for a newly given award.
 *
 * The email goes to the site's owner (or the owner of its creator profile)
 * with the badge embed code; when nobody has claimed it yet, to the
 * creator's private contact email with the listing's claim link instead
 * (claiming unlocks the badge and makes the site's link followed). Sent once
 * (awards.notifiedAt), through emails.deliver (opt-outs, unsubscribe, log).
 *
 * The social post is queued for the desk (social.queueAward): Claude writes
 * the captions and an admin approves them. Not for the honorary First 100.
 */
export const awardAnnounced = internalAction({
  args: { awardId: v.id("awards") },
  returns: v.null(),
  handler: async (ctx, { awardId }) => {
    const data = await ctx.runQuery(internal.notify.announcement, { awardId });
    if (!data) return null;
    const award = data.award as Doc<"awards">;
    const name = TIER_NAMES[award.tier];
    const honorary = award.tier === "F100";
    const label = honorary ? `First 100 · Honorary No. ${award.period}` : `${name} · ${formatDay(award.date)}`;
    // "won Site of the Day" / "is one of the First 100".
    const verb = honorary ? "is one of the" : "won";
    const pageUrl = `${siteUrl()}/awards/${award.slug}`;

    if (!award.notifiedAt) {
      const contact = await ctx.runMutation(internal.social.studioContact, {
        listingId: award.listingId,
        freshToken: newClaimToken(),
      });
      if (contact) {
        const first = contact.name.split(" ")[0] || "there";
        const subject = `${data.listing.title} ${verb} ${name} on Shemoqmedi`;
        const extras = (await ctx.runQuery(internal.votingEmails.awardExtras, { listingId: award.listingId })) as {
          summary: {
            final: number | null;
            jurors: number;
            pillars: { name: string; weight: number; value: number }[];
            reviews: { name: string; title: string; score: number; comment: string }[];
          };
          cover: string | null;
          claimed: boolean;
          slug: string;
        } | null;
        const listingUrl = `${siteUrl()}/sites/${data.listing.slug}`;
        const collect = contact.claimUrl
          ? { label: "Collect your badge", href: contact.claimUrl }
          : { label: "Collect your badge", href: `${siteUrl()}/account/badges` };
        const intro = honorary
          ? [
              `Hi ${first},`,
              `${data.listing.title} is one of the First 100: the first hundred sites listed on Shemoqmedi, marked with an honorary badge. Thank you for being here early.`,
              contact.claimUrl
                ? "Claim your listing (free, one minute) to collect the badge for your site. Claiming also turns the link to your site into a followed link."
                : "Collect the badge for your site: it links back to your listing on Shemoqmedi.",
            ]
          : [
              `Hi ${first},`,
              `${data.listing.title} won ${label} on Shemoqmedi. Congratulations: the jury scored it among the best websites of its round.`,
              contact.claimUrl
                ? "Claim your listing (free, one minute) to collect your badge. Claiming also turns the link to your site into a followed link."
                : "Collect your badge to show the award on your site. It links back to your award page, and you can pick the round seal, the strip or the tall spine that stands on your site's edge.",
            ];
        const sections = extras ? verdictSections(extras.summary) : [];
        // The award's A4 certificate is private to the site's owner: it opens
        // only on their Achievements page on the site (/account/badges), never
        // from a link in an email. Its number stays checkable on /verify.
        const achievementsUrl = `${siteUrl()}/account/badges`;
        const certificateLine = contact.claimUrl
          ? `Your A4 certificate, ready to print or post, is waiting too: once you've claimed the listing, sign in and download it from your achievements.`
          : `Your A4 certificate, ready to print or post, is on your achievements page. Sign in to download it.`;
        sections.push({
          title: "Your certificate",
          html: `<p style="margin:0;font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.6;color:#0A0A0A">${escapeHtml(certificateLine)} <a href="${achievementsUrl}" style="color:#FF4D00">Your achievements</a></p>`,
        });
        sections.push({
          title: "Share the win",
          html: `<p style="margin:0;font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.6;color:#0A0A0A">We share every award on our Instagram, Facebook and LinkedIn. When you post about it, tag Shemoqmedi and link your award page, and we'll reshare it: <a href="${pageUrl}" style="color:#FF4D00">${escapeHtml(pageUrl)}</a></p>`,
        });
        const message: Message = {
          subject,
          text: [
            ...intro,
            `${collect.label}: ${collect.href}`,
            ...(extras ? verdictText(extras.summary) : []),
            `${certificateLine} ${achievementsUrl}`,
            `Your award page: ${pageUrl}`,
            "Shemoqmedi",
          ].join("\n\n"),
          paragraphs: intro.map((x) => escapeHtml(x)),
          eyebrow: honorary ? "First 100" : name,
          headline: honorary ? `${data.listing.title} is one of the First 100` : `${data.listing.title} won ${name}`,
          preheader: honorary ? "Your honorary badge is ready." : "Congratulations. Your badge is ready to collect.",
          badges: [
            { src: `${siteUrl()}/badge/${award.slug}/png?shape=seal`, alt: `${label} badge`, href: pageUrl, width: 240 },
            { src: `${siteUrl()}/badge/${award.slug}/png?shape=spine`, alt: `${label} spine badge`, href: pageUrl, width: 72 },
          ],
          primary: collect,
          sections,
          image: extras?.cover ? { src: extras.cover, alt: `${data.listing.title} screenshot`, href: listingUrl } : undefined,
          imageAt: "bottom",
          button: { label: "See your award page", href: pageUrl },
        };
        const result = await deliver(ctx, contact.email, message, {
          kind: "award",
          listingId: award.listingId,
          creatorId: contact.creatorId ?? undefined,
        });
        if (result.status === "sent") await ctx.runMutation(internal.notify.markNotified, { awardId });
        else console.warn(`Winner email for ${award.slug} not sent: ${result.error ?? result.status}`);
      }
    }

    const postId = await ctx.runMutation(internal.social.queueAward, { awardId });
    // The admins' copy, one push for the award and its queued post: it opens
    // the post in the Studio when one was queued, else the admin's awards.
    // Not for the honorary First 100, given by hand in bulk.
    if (!honorary) {
      await pushAdmins(ctx, {
        title: `${name}: ${data.listing.title}`,
        body: `${data.listing.title} by ${data.listing.creditName} ${verb} ${label}.${postId ? " Its post is waiting in the Studio." : ""}`,
        url: postId ? studioPostUrl(postId) : adminUrl("/awards"),
        tag: `award-${awardId}`,
      });
    }
    return null;
  },
});

export const adminEmails = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const users = await ctx.db.query("users").take(2000);
    return users.filter((u) => u.role === "admin" || u.role === "super_admin").map((u) => u.email);
  },
});

/** The Site of the Day queue was empty: no winner today. Tell the admins to push the jury. */
export const emptyDay = internalAction({
  args: { day: v.string() },
  returns: v.null(),
  handler: async (ctx, { day }) => {
    const to = await ctx.runQuery(internal.notify.adminEmails, {});
    const error = await sendEmail({
      to,
      subject: `No Site of the Day for ${formatDay(day)}`,
      text: `The Site of the Day queue was empty, so ${formatDay(day)} has no winner. Ask the jury to score this week's batch, or give the day a winner by hand on the Awards page.`,
      html: emailHtml([
        `The Site of the Day queue was empty, so <strong>${formatDay(day)}</strong> has no winner.`,
        "Ask the jury to score this week's batch, or give the day a winner by hand on the admin Awards page.",
      ]),
    });
    if (error) console.warn(`Empty-day alert for ${day} not sent: ${error}`);
    await pushAdmins(ctx, {
      title: `No Site of the Day for ${formatDay(day)}`,
      body: "The queue was empty. Ask the jury to score, or give the day a winner by hand.",
      url: adminUrl("/awards"),
      tag: `empty-day-${day}`,
    });
    return null;
  },
});

export const roundInfo = internalQuery({
  args: { roundId: v.id("rounds") },
  returns: v.union(v.object({ kind: v.string(), period: v.string() }), v.null()),
  handler: async (ctx, { roundId }) => {
    const r = await ctx.db.get(roundId);
    return r ? { kind: r.kind, period: r.period } : null;
  },
});

/** A Site of the Month / Year round ended without an eligible winner. */
export const noRoundWinner = internalAction({
  args: { roundId: v.id("rounds") },
  returns: v.null(),
  handler: async (ctx, { roundId }) => {
    const round = await ctx.runQuery(internal.notify.roundInfo, { roundId });
    if (!round) return null;
    const name = round.kind === "SOTM" ? "Site of the Month" : "Site of the Year";
    const to = await ctx.runQuery(internal.notify.adminEmails, {});
    const error = await sendEmail({
      to,
      subject: `No ${name} for ${round.period}`,
      text: `The ${name} round for ${round.period} closed without an eligible winner (too few jury votes, or no candidates). You can give it by hand on the Awards page.`,
      html: emailHtml([
        `The <strong>${name}</strong> round for ${round.period} closed without an eligible winner (too few jury votes, or no candidates).`,
        "You can give it by hand on the admin Awards page.",
      ]),
    });
    if (error) console.warn(`No-winner alert for ${name} ${round.period} not sent: ${error}`);
    await pushAdmins(ctx, {
      title: `No ${name} for ${round.period}`,
      body: "The round closed without an eligible winner. You can give it by hand.",
      url: adminUrl("/awards"),
      tag: `no-winner-${roundId}`,
    });
    return null;
  },
});
