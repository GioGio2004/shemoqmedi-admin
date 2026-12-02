// Saving a post's pictures and videos from the Studio, to post them by hand
// (LinkedIn, TikTok) or keep them.
//
// The files live on ImageKit (pictures) and R2 (videos), another origin, where
// <a download> is ignored: each file is fetched (both allow CORS from the
// Studio) and saved from a blob. On a phone the files go to the share sheet
// ("Save image" / "Save video" puts them in Photos); on a computer each one is
// downloaded. A file that can't be fetched opens in a new tab instead.

export type DownloadItem = { url: string; kind?: "image" | "video" | null };

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/** A file name: "<base>-<n>.<ext>", lower case, letters, digits and dashes only. */
export function fileName(base: string, index: number, total: number, type: string, url: string) {
  const slug =
    base
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "shemoqmedi-post";
  const fromUrl = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(new URL(url, "https://x.invalid").pathname)?.[1]?.toLowerCase();
  const ext = EXT[type.split(";")[0].trim().toLowerCase()] ?? fromUrl ?? "bin";
  return total > 1 ? `${slug}-${index + 1}.${ext}` : `${slug}.${ext}`;
}

/** The original file: no ImageKit resize (a ?tr= the Studio adds for thumbnails). */
export function originalUrl(url: string) {
  try {
    const u = new URL(url);
    if (u.hostname === "ik.imagekit.io") u.searchParams.delete("tr");
    return u.toString();
  } catch {
    return url;
  }
}

async function fetchFile(item: DownloadItem, base: string, index: number, total: number): Promise<File> {
  const url = originalUrl(item.url);
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`Could not get the file (${res.status}).`);
  const blob = await res.blob();
  const type = blob.type || (item.kind === "video" ? "video/mp4" : "image/jpeg");
  return new File([blob], fileName(base, index, total, type, url), { type });
}

function save(file: File) {
  const href = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = href;
  a.download = file.name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for the browser to start the download.
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

const touch = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;

/**
 * Saves the files. `base` names them (the post's title). Returns how they
 * went: "shared" (phone share sheet), "saved", or "opened" when a file could
 * only be opened in a new tab.
 */
export async function downloadMedia(items: readonly DownloadItem[], base: string): Promise<"shared" | "saved" | "opened" | "cancelled"> {
  if (items.length === 0) return "saved";
  let files: File[];
  try {
    files = await Promise.all(items.map((it, i) => fetchFile(it, base, i, items.length)));
  } catch {
    // Not fetchable here (CORS, offline): the browser opens them, where they can be saved by hand.
    for (const it of items) window.open(originalUrl(it.url), "_blank", "noopener");
    return "opened";
  }
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (touch() && nav.share && nav.canShare?.({ files })) {
    try {
      await nav.share({ files });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // Share refused (too many or too large): fall back to downloads.
    }
  }
  for (const [i, f] of files.entries()) {
    save(f);
    // Browsers drop downloads started in the same instant.
    if (i < files.length - 1) await new Promise((r) => setTimeout(r, 350));
  }
  return "saved";
}
