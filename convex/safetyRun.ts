"use node";

// Runs one safety check (lib/safety.ts) in the Node runtime: Quad9's DNS over
// HTTPS answers only HTTP/2, which needs node:http2. Saves through
// safety.save; never touches the database itself.

import http2 from "node:http2";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { checkSite, dnsQuery, dnsRcode } from "./lib/safety";

/** One HTTP/2 connection to Quad9 for all the names a check asks about. */
function quad9Client() {
  let session: http2.ClientHttp2Session | null = null;
  const connect = () => {
    if (!session || session.closed || session.destroyed) {
      session = http2.connect("https://dns.quad9.net");
      session.on("error", () => session?.destroy());
    }
    return session;
  };
  const query = (name: string) =>
    new Promise<number | null>((resolve) => {
      let settled = false;
      const finish = (code: number | null) => {
        if (!settled) {
          settled = true;
          resolve(code);
        }
      };
      try {
        const req = connect().request({ ":path": `/dns-query?dns=${dnsQuery(name)}`, accept: "application/dns-message" });
        const chunks: Buffer[] = [];
        let status = 0;
        req.on("response", (headers) => (status = Number(headers[":status"])));
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => finish(status === 200 ? dnsRcode(new Uint8Array(Buffer.concat(chunks))) : null));
        req.on("error", () => finish(null));
        req.setTimeout(8000, () => {
          req.close();
          finish(null);
        });
        req.end();
      } catch {
        finish(null);
      }
    });
  return { query, close: () => session?.close() };
}

export const run = internalAction({
  args: { key: v.string(), url: v.string() },
  returns: v.null(),
  handler: async (ctx, { key, url }) => {
    // Tests (convex-test) run scheduled functions too: never go to the network there.
    if (!process.env.CONVEX_CLOUD_URL) {
      await ctx.runMutation(internal.safety.save, { key, error: "Safety checks run on a Convex deployment only." });
      return null;
    }
    const quad9 = quad9Client();
    try {
      const result = await checkSite(url, {
        fetch,
        quad9: quad9.query,
        pagespeedKey: process.env.PAGESPEED_API_KEY,
        now: Date.now(),
      });
      await ctx.runMutation(internal.safety.save, { key, result });
    } catch (err) {
      await ctx.runMutation(internal.safety.save, { key, error: err instanceof Error ? err.message : String(err) });
    } finally {
      quad9.close();
    }
    return null;
  },
});
