// Jury panels, edited by an admin on the Jury page. A juror's panel is a slug
// (jurors.category); the slug is made from the first name and never changes,
// so renaming a panel keeps its jurors and their links.

import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireAdmin } from "./authHelpers";
import { cleanText, fail, slugify } from "./lib/listingHelpers";
import { listPanels, panelRows } from "./lib/juryPanels";

const NAME_MAX = 60;

function cleanNames(args: { name: string; nameKa?: string }) {
  return {
    name: cleanText(args.name, "Panel name", NAME_MAX),
    nameKa: cleanText(args.nameKa ?? "", "Georgian name", NAME_MAX, false) || undefined,
  };
}

function assertNewName(rows: Doc<"juryPanels">[], name: string, except?: string) {
  const key = name.toLowerCase();
  if (rows.some((r) => r.slug !== except && r.name.toLowerCase() === key)) fail(`There is already a panel called ${name}.`);
}

async function jurorsOn(ctx: MutationCtx, slug: string) {
  return (await ctx.db.query("jurors").collect()).filter((j) => j.category === slug).length;
}

/** Admin: the panels in order, with how many jurors (any status) are on each. */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      slug: v.string(),
      name: v.string(),
      nameKa: v.union(v.string(), v.null()),
      jurors: v.number(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const panels = await listPanels(ctx);
    const jurors = await ctx.db.query("jurors").collect();
    return panels.map((p) => ({
      slug: p.slug,
      name: p.name,
      nameKa: p.nameKa,
      jurors: jurors.filter((j) => j.category === p.slug).length,
    }));
  },
});

/** Admin: a new panel, last in the list. Returns its slug. */
export const add = mutation({
  args: { name: v.string(), nameKa: v.optional(v.string()) },
  returns: v.object({ slug: v.string() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { name, nameKa } = cleanNames(args);
    const rows = await panelRows(ctx);
    assertNewName(rows, name);
    const base = slugify(name, "panel");
    let slug = base;
    for (let i = 2; rows.some((r) => r.slug === slug); i++) slug = `${base}-${i}`;
    await ctx.db.insert("juryPanels", { slug, name, nameKa, order: rows.length ? rows[rows.length - 1].order + 1 : 0 });
    return { slug };
  },
});

/** Admin: rename a panel. Its jurors stay on it. nameKa "" clears the Georgian name. */
export const update = mutation({
  args: { slug: v.string(), name: v.string(), nameKa: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { slug, ...args }) => {
    await requireAdmin(ctx);
    const { name, nameKa } = cleanNames(args);
    const rows = await panelRows(ctx);
    const row = rows.find((r) => r.slug === slug);
    if (!row) fail("Panel not found.");
    assertNewName(rows, name, slug);
    await ctx.db.patch(row._id, { name, nameKa });
    return null;
  },
});

/** Admin: move a panel one place up or down (the order of the /jury page). */
export const move = mutation({
  args: { slug: v.string(), direction: v.union(v.literal("up"), v.literal("down")) },
  returns: v.null(),
  handler: async (ctx, { slug, direction }) => {
    await requireAdmin(ctx);
    const rows = await panelRows(ctx);
    const i = rows.findIndex((r) => r.slug === slug);
    if (i < 0) fail("Panel not found.");
    const j = direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= rows.length) return null;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    // Renumber all of them: orders stay 0..n-1 whatever they were before.
    for (const [order, r] of rows.entries()) if (r.order !== order) await ctx.db.patch(r._id, { order });
    return null;
  },
});

/** Admin: remove an empty panel. Refused while any juror is on it, and for the last one. */
export const remove = mutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    await requireAdmin(ctx);
    const rows = await panelRows(ctx);
    const row = rows.find((r) => r.slug === slug);
    if (!row) fail("Panel not found.");
    if (rows.length === 1) fail("Keep at least one panel.");
    const n = await jurorsOn(ctx, slug);
    if (n > 0) fail(`${n} ${n === 1 ? "juror is" : "jurors are"} on ${row.name}. Move them to another panel first.`);
    await ctx.db.delete(row._id);
    return null;
  },
});
