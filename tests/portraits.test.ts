/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { publicPhotoOf } from "../convex/portraits";

// SEO audit, 4 Dec 2026: Clerk's image host blocks crawlers, so public pages
// show our ImageKit copy of a creator's or juror's photo (convex/portraits.ts),
// and the site reads every public listing, not just the newest 200.

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const CLERK = "https://img.clerk.com/photo-a";
const COPY = "https://ik.imagekit.io/x/portraits/portrait_a.jpg";

async function setup() {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) =>
    ctx.db.insert("users", {
      externalId: "u1",
      name: "Ana",
      email: "ana@example.com",
      profilePicture: CLERK,
      hasImage: true,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const site = async (url: string, status: "in_voting" | "awarded" = "in_voting") => {
    const coverId = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
    const { id } = await t.mutation(internal.importer.insertImported, {
      url,
      title: url.replace("https://", ""),
      tagline: "A site.",
      category: "architecture",
      technologies: [],
      region: "global",
      creatorTier: "agency",
      creditName: "Studio",
      status,
      votingDaysLeft: 6,
      isClaimed: false,
      coverId,
      source: "seed",
    });
    return id as Id<"listings">;
  };
  return { t, userId, site };
}

const copiesScheduled = (t: Awaited<ReturnType<typeof setup>>["t"]) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.startsWith("portraits")),
  );

describe("public portraits", () => {
  it("uses the copy only while it is a copy of the current photo", () => {
    expect(publicPhotoOf({ profilePicture: CLERK, publicPhoto: { source: CLERK, url: COPY, fileId: "f1" } })).toBe(COPY);
    expect(publicPhotoOf({ profilePicture: "https://img.clerk.com/new", publicPhoto: { source: CLERK, url: COPY, fileId: "f1" } })).toBe(
      "https://img.clerk.com/new",
    );
    expect(publicPhotoOf({ profilePicture: CLERK, publicPhoto: undefined })).toBe(CLERK);
    expect(publicPhotoOf({ profilePicture: undefined, publicPhoto: undefined })).toBeNull();
  });

  it("copies photos of people with a public profile only", async () => {
    const { t, userId, site } = await setup();
    await t.mutation(internal.portraits.syncAll, {});
    expect(await copiesScheduled(t)).toHaveLength(0); // no profile yet

    const listingId = await site("https://studio.example");
    await t.run(async (ctx) => {
      const listing = await ctx.db.get(listingId);
      await ctx.db.patch(listing!.creatorId!, { claimedBy: userId, isClaimed: true });
    });
    await t.mutation(internal.portraits.syncAll, {});
    const scheduled = await copiesScheduled(t);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].args[0]).toMatchObject({ userId, source: CLERK });
  });

  it("shows the copy on the creator directory once saved, and drops stale copies", async () => {
    const { t, userId, site } = await setup();
    const listingId = await site("https://studio.example");
    await t.run(async (ctx) => {
      const listing = await ctx.db.get(listingId);
      await ctx.db.patch(listing!.creatorId!, { claimedBy: userId, isClaimed: true });
    });
    expect((await t.query(api.creators.listPublic, {}))[0].photoUrl).toBe(CLERK);

    await t.mutation(internal.portraits.save, { userId, source: CLERK, url: COPY, fileId: "f1" });
    expect((await t.query(api.creators.listPublic, {}))[0].photoUrl).toBe(COPY);

    // A copy of a photo they no longer have is not saved.
    await t.mutation(internal.portraits.save, { userId, source: "https://img.clerk.com/old", url: "x", fileId: "f2" });
    expect((await t.run((ctx) => ctx.db.get(userId)))!.publicPhoto?.fileId).toBe("f1");

    // Photo removed in Clerk: the copy goes too.
    await t.mutation(internal.users.upsertFromClerk, {
      data: {
        id: "u1",
        first_name: "Ana",
        image_url: "https://img.clerk.com/default",
        has_image: false,
        primary_email_address_id: "e1",
        email_addresses: [{ id: "e1", email_address: "ana@example.com" }],
      },
    });
    expect((await t.run((ctx) => ctx.db.get(userId)))!.publicPhoto).toBeUndefined();
  });
});

describe("listPublicPage", () => {
  it("walks every public listing a page at a time, newest first", async () => {
    const { t, site } = await setup();
    for (const n of [1, 2, 3]) await site(`https://site${n}.example`);
    await site("https://old.example", "awarded");

    const seen: string[] = [];
    for (const status of ["in_voting", "awarded", "archived"] as const) {
      let cursor: string | null = null;
      for (;;) {
        const res: { page: { url: string }[]; isDone: boolean; continueCursor: string } = await t.query(
          api.listings.listPublicPage,
          { status, paginationOpts: { numItems: 2, cursor } },
        );
        seen.push(...res.page.map((l) => l.url));
        if (res.isDone) break;
        cursor = res.continueCursor;
      }
    }
    expect(seen.sort()).toEqual(
      ["https://old.example", "https://site1.example", "https://site2.example", "https://site3.example"].sort(),
    );
  });
});
