import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { fail } from "./listingHelpers";
import { DEFAULT_JURY_PANELS } from "./taxonomy";

/** A jury panel as the site shows it. */
export type JuryPanel = { slug: string; name: string; nameKa: string | null; order: number };

function fromRow(row: Doc<"juryPanels">): JuryPanel {
  return { slug: row.slug, name: row.name, nameKa: row.nameKa ?? null, order: row.order };
}

const DEFAULTS: JuryPanel[] = DEFAULT_JURY_PANELS.map((p, order) => ({
  slug: p.slug,
  name: p.name,
  nameKa: p.nameKa ?? null,
  order,
}));

// One read of the (small) table per function call, however many jurors it shows.
const cache = new WeakMap<object, Promise<JuryPanel[]>>();

async function readPanels(ctx: QueryCtx): Promise<JuryPanel[]> {
  const rows = await ctx.db.query("juryPanels").collect();
  if (rows.length === 0) return DEFAULTS;
  return rows.map(fromRow).sort((a, b) => a.order - b.order);
}

/**
 * The jury panels in order: the juryPanels table, or the nine the site started
 * with while an admin has not edited them yet. Read-only callers only: a
 * function that changes panels reads them with panelRows.
 */
export function listPanels(ctx: QueryCtx): Promise<JuryPanel[]> {
  let panels = cache.get(ctx.db);
  if (!panels) {
    panels = readPanels(ctx);
    cache.set(ctx.db, panels);
  }
  return panels;
}

/** What a juror carries about their panel: its name, Georgian name and place in the list. */
export const vJurorPanel = v.object({ name: v.string(), nameKa: v.union(v.string(), v.null()), order: v.number() });

/** A juror's panel as vJurorPanel (null: no panel, or one that no longer exists). */
export async function panelOf(ctx: QueryCtx, slug: string | undefined) {
  if (!slug) return null;
  const panel = (await listPanels(ctx)).find((p) => p.slug === slug);
  return panel ? { name: panel.name, nameKa: panel.nameKa, order: panel.order } : null;
}

/** Refuses a slug that is not one of the panels. */
export async function assertPanel(ctx: QueryCtx, slug: string) {
  if (!(await listPanels(ctx)).some((p) => p.slug === slug)) fail("Pick one of the jury panels.");
}

/**
 * The panel rows in order, for a function that changes them. The first edit
 * writes the starting nine to the table, so every panel is a row from then on.
 */
export async function panelRows(ctx: MutationCtx): Promise<Doc<"juryPanels">[]> {
  const rows = await ctx.db.query("juryPanels").collect();
  if (rows.length > 0) return rows.sort((a, b) => a.order - b.order);
  for (const p of DEFAULTS) {
    await ctx.db.insert("juryPanels", { slug: p.slug, name: p.name, nameKa: p.nameKa ?? undefined, order: p.order });
  }
  return (await ctx.db.query("juryPanels").collect()).sort((a, b) => a.order - b.order);
}
