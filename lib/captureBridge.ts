"use client";

// Talks to the Shemoqmedi Capture browser extension (Desktop/shemoqmedi-capture,
// loaded unpacked in Chrome). Its content script (bridge.js) runs on this
// admin only and answers window messages:
//
//   page → { source: "shemoqmedi-admin", type, id, … }
//   ext  → { source: "shemoqmedi-capture", type, id, ok, … }
//
// The captures stay in the extension (chrome.storage.local) until they are
// uploaded here; the extension never sees the admin's session.

import { useCallback, useEffect, useState } from "react";

/** One capture as the extension keeps it (background.js `save`). */
export type Capture = {
  id: string;
  url: string;
  host: string;
  title: string;
  presetId: string;
  preset: string;
  size: string;
  mode: "visible" | "full";
  width: number;
  height: number;
  cut: boolean;
  bytes: number;
  createdAt: number;
  /** A small WebP data URL of the top of the picture. */
  thumb: string;
  sent: { listingId: string; title: string; slot: "cover" | "gallery"; at: number } | null;
};

const PAGE = "shemoqmedi-admin";
const EXT = "shemoqmedi-capture";

type Reply = { source: string; type: string; id?: string; ok?: boolean; error?: string } & Record<string, unknown>;

function isReply(e: MessageEvent): e is MessageEvent<Reply> {
  return e.source === window && e.origin === window.location.origin && e.data?.source === EXT;
}

let seq = 0;

function request<T>(type: string, payload: Record<string, unknown> = {}, timeoutMs = 4000): Promise<T> {
  const id = `${Date.now()}-${++seq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("The Shemoqmedi Capture extension did not answer. Reload this page."));
    }, timeoutMs);
    function onMessage(e: MessageEvent) {
      if (!isReply(e) || e.data.id !== id) return;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (e.data.ok) resolve(e.data as T);
      else reject(new Error(e.data.error ?? "The capture extension refused that."));
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: PAGE, type, id, ...payload }, window.location.origin);
  });
}

export type CaptureStatus = "checking" | "missing" | "ready";

/** The extension's captures, kept current while this page is open. */
export function useCaptures() {
  const [status, setStatus] = useState<CaptureStatus>("checking");
  const [captures, setCaptures] = useState<Capture[]>([]);

  const refresh = useCallback(async () => {
    try {
      const { captures: list } = await request<{ captures: Capture[] }>("list");
      setCaptures(list);
      setStatus("ready");
    } catch {
      setStatus((s) => (s === "ready" ? s : "missing"));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    // The extension says "changed" when a capture is taken, sent or deleted,
    // and "ready" when it starts on a page.
    const onMessage = (e: MessageEvent) => {
      if (isReply(e) && !e.data.id && (e.data.type === "changed" || e.data.type === "ready")) void refresh();
    };
    window.addEventListener("message", onMessage);
    request("hello", {}, 1500).then(
      () => {
        if (alive) void refresh();
      },
      () => {
        if (alive) setStatus("missing");
      },
    );
    return () => {
      alive = false;
      window.removeEventListener("message", onMessage);
    };
  }, [refresh]);

  return {
    status,
    captures,
    refresh,
    /** The full PNG as a File, ready for useMediaUpload. */
    async file(c: Capture): Promise<File> {
      const { dataUrl } = await request<{ dataUrl: string }>("image", { capture: c.id }, 20000);
      const blob = await (await fetch(dataUrl)).blob();
      return new File([blob], `${c.host || "site"}-${c.presetId}.png`, { type: "image/png" });
    },
    markSent: (c: Capture, sent: Omit<NonNullable<Capture["sent"]>, "at">) => request("sent", { capture: c.id, sent }),
    remove: (ids: string[]) => request("delete", { captures: ids }),
    clearSent: () => request("clearSent"),
  };
}
