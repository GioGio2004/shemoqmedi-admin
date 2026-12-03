import "server-only";
import { ImageResponse } from "next/og";
import type { AnyBadge } from "@/lib/studio/badges";
import { badgeSvg, type BadgeShape, type BadgeTheme } from "./svg";

// A badge as a PNG response, drawn at 3x like the storefront's
// /badge/<award>/png, so the Studio places both the same way.

const SCALE = 3;

export function badgePng(badge: AnyBadge, shape: BadgeShape, theme: BadgeTheme | undefined, headers: Record<string, string>) {
  const art = badgeSvg({ badge, shape, theme });
  const width = Math.round(art.width * SCALE);
  const height = Math.round(art.height * SCALE);
  const src = `data:image/svg+xml;base64,${Buffer.from(art.svg).toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex" }}>
        <img src={src} width={width} height={height} style={{ width, height }} alt="" />
      </div>
    ),
    { width, height, headers },
  );
}
