// Safety checks of submitted and listed websites (lib/safety.ts does the
// checking; safetyRun.ts runs it in the Node runtime).
//
// When a check runs:
//   a new submission from the 30-second form   quickSubmit.submit
//   a new listing (full form, or an admin's)    listings.submit, admin.createListing
//   every Sunday, for every open submission and every listing on the site
//   whenever an admin presses "Check again"
//
// One row per website (lib/domains.ts domainKey), so a submission and the
// listing made from it share their check. When a site turns dangerous, the
// admins get a push. Nothing is unpublished automatically: editors decide.

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireAdmin } from "./authHelpers";
import { domainKey } from "./lib/domains";
import { safetyReason, safetyResult, safetyVerdict, hostOf } from "./lib/safety";
import { pushAdmins } from "./push";
import { adminUrl } from "../lib/hosts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A run older than this is treated as lost (the action died), so a new one may start. */
const STALE_RUN_MS = 10 * MINUTE;
/** Weekly re-checks go one site at a time, this far apart (PageSpeed takes up to a minute). */
const WEEKLY_SPACING_MS = 30_000;

export type SafetyTrigger = "submission" | "listing" | "weekly" | "manual";
export const safetyTrigger = v.union(
  v.literal("submission"),
  v.literal("listing"),
  v.literal("weekly"),
  v.literal("manual"),
);

const safetyRow = v.object({
  url: v.string(),
  status: v.union(v.literal("running"), v.literal("done"), v.literal("error")),
  trigger: safetyTrigger,
  requestedAt: v.number(),
  finishedAt: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
  verdict: v.union(safetyVerdict, v.null()),
  reasons: v.array(safetyReason),
  finalUrl: v.union(v.string(), v.null()),
  pageTitle: v.union(v.string(), v.null()),
  registeredAt: v.union(v.number(), v.null()),
  lists: v.union(safetyResult.fields.lists, v.null()),
  hosts: v.array(v.string()),
  rendered: v.boolean(),
  screenshot: v.union(v.string(), v.null()),
});

function toRow(c: Doc<"safetyChecks">) {
  return {
    url: c.url,
    status: c.status,
    trigger: c.trigger,
    requestedAt: c.requestedAt,
    finishedAt: c.finishedAt ?? null,
    error: c.error ?? null,
    verdict: c.verdict ?? null,
    reasons: c.reasons ?? [],
    finalUrl: c.finalUrl ?? null,
    pageTitle: c.pageTitle ?? null,
    registeredAt: c.registeredAt ?? null,
    lists: c.lists ?? null,
    hosts: c.hosts ?? [],
    rendered: c.rendered ?? false,
    screenshot: c.screenshot ?? null,
  };
}

async function rowFor(ctx: QueryCtx, key: string) {
  return await ctx.db
    .query("safetyChecks")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

/**
 * Start a check of `url` unless one is running, or a finished one is younger
 * than `freshMs`. Returns what happened.
 */
export async function queueSafetyCheck(
  ctx: MutationCtx,
  url: string,
  trigger: SafetyTrigger,
  options: { freshMs?: number } = {},
): Promise<"queued" | "running" | "fresh"> {
  const key = domainKey(url);
  const now = Date.now();
  const row = await rowFor(ctx, key);
  if (row?.status === "running" && now - row.requestedAt < STALE_RUN_MS) return "running";
  if (row?.status === "done" && row.finishedAt && now - row.finishedAt < (options.freshMs ?? 0)) return "fresh";
  if (row) {
    await ctx.db.patch(row._id, { url, status: "running", trigger, requestedAt: now, error: undefined });
  } else {
    await ctx.db.insert("safetyChecks", { key, url, status: "running", trigger, requestedAt: now });
  }
  await ctx.scheduler.runAfter(0, internal.safetyRun.run, { key, url });
  return "queued";
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin
// ─────────────────────────────────────────────────────────────────────────────

/** The latest check of a website, for the review pages. */
export const forUrl = query({
  args: { url: v.string() },
  returns: v.union(safetyRow, v.null()),
  handler: async (ctx, { url }) => {
    await requireAdmin(ctx);
    const row = await rowFor(ctx, domainKey(url));
    return row ? toRow(row) : null;
  },
});

/** "Check again": run a fresh check now. */
export const request = mutation({
  args: { url: v.string() },
  returns: v.null(),
  handler: async (ctx, { url }) => {
    await requireAdmin(ctx);
    if (!/^https?:\/\//i.test(url) || !hostOf(url)) throw new ConvexError("That isn't a web address.");
    const outcome = await queueSafetyCheck(ctx, url, "manual");
    if (outcome === "running") throw new ConvexError("A safety check of this site is already running.");
    return null;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Running it
// ─────────────────────────────────────────────────────────────────────────────

export const queue = internalMutation({
  args: { url: v.string(), trigger: safetyTrigger, freshMs: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { url, trigger, freshMs }) => {
    await queueSafetyCheck(ctx, url, trigger, { freshMs });
    return null;
  },
});

/** Where an admin looks at this website: its listing, else the submissions page. */
async function reviewLink(ctx: MutationCtx, key: string) {
  const listing = (
    await ctx.db
      .query("listings")
      .withIndex("by_domainKey", (q) => q.eq("domainKey", key))
      .take(10)
  ).find((l) => l.status !== "rejected");
  return adminUrl(listing ? `/review/${listing._id}` : "/review/quick");
}

export const save = internalMutation({
  args: { key: v.string(), result: v.optional(safetyResult), error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { key, result, error }) => {
    const row = await rowFor(ctx, key);
    if (!row) return null;
    const now = Date.now();
    if (!result) {
      await ctx.db.patch(row._id, { status: "error", error: (error ?? "The check failed.").slice(0, 500), finishedAt: now });
      return null;
    }
    await ctx.db.patch(row._id, {
      status: "done",
      error: undefined,
      finishedAt: now,
      previousVerdict: row.verdict,
      verdict: result.verdict,
      reasons: result.reasons,
      finalUrl: result.finalUrl,
      pageTitle: result.pageTitle,
      registeredAt: result.registeredAt,
      lists: result.lists,
      hosts: result.hosts,
      rendered: result.rendered,
      screenshot: result.screenshot,
    });
    if (result.verdict === "danger" && row.verdict !== "danger") {
      const why = result.reasons.find((r) => r.level === "danger")?.text ?? "";
      await pushAdmins(ctx, {
        title: "Safety check: don't open this site",
        body: `${hostOf(row.url)} · ${why}`.slice(0, 180),
        url: await reviewLink(ctx, key),
        tag: `safety-${key}`,
      });
    }
    return null;
  },
});

/** Sunday: re-check every open submission and every site with a listing, one at a time. */
export const weekly = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const urls = new Map<string, string>();
    for (const status of ["pending", "in_voting", "awarded", "archived"] as const) {
      const listings = await ctx.db
        .query("listings")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      for (const l of listings) urls.set(l.domainKey ?? domainKey(l.url), l.url);
    }
    for (const status of ["received", "preparing"] as const) {
      const open = await ctx.db
        .query("quickSubmissions")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      for (const s of open) if (!urls.has(s.domain)) urls.set(s.domain, s.url);
    }
    let i = 0;
    for (const url of urls.values()) {
      await ctx.scheduler.runAfter(i++ * WEEKLY_SPACING_MS, internal.safety.queue, {
        url,
        trigger: "weekly",
        freshMs: DAY,
      });
    }
    return null;
  },
});
