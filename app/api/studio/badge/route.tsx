import { badgePng } from "@/lib/badge/png";
import { getDocsViewer } from "@/lib/docsAccess";
import { parseAnyBadge } from "@/lib/studio/badges";

// /api/studio/badge?ref=any:<TIER>:<value>&shape=seal|tag|spine&theme=light|dark
//
// Any of the six award badges as a PNG, for the Studio's post pictures (the
// "Every badge" chips, lib/studio/badges.ts). Admins only: the storefront
// serves a badge only for a real award (/badge/<award slug>), so nobody can
// make one up; this route must never be open.

export async function GET(request: Request) {
  const viewer = await getDocsViewer();
  if (viewer.status !== "ok") {
    return new Response(viewer.status === "signed-out" ? "Sign in" : "Admins only", { status: viewer.status === "signed-out" ? 401 : 403, headers: { "Cache-Control": "no-store" } });
  }
  const query = new URL(request.url).searchParams;
  const badge = parseAnyBadge(query.get("ref") ?? "");
  if (!badge) return new Response("No such badge", { status: 404, headers: { "Cache-Control": "no-store" } });
  const theme = query.get("theme");
  const shape = query.get("shape");
  return badgePng(badge, shape === "tag" || shape === "spine" ? shape : "seal", theme === "light" || theme === "dark" ? theme : undefined, { "Cache-Control": "private, max-age=3600" });
}
