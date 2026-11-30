// Safety check of a submitted website, so nobody on the team has to open an
// unknown link to find out whether it is a trap.
//
// Nothing here renders the site on our side. The HTML and its scripts are
// downloaded as plain text and scanned; public blocklists are asked about the
// domain and every host the page loads; Google's PageSpeed (Lighthouse, on
// Google's servers) renders it for a screenshot and the hosts it really loads.
//
// Sources, all free and keyless:
//   Cloudflare's malware-blocking resolver  security.cloudflare-dns.com
//   Quad9's resolver (threat feeds from many security vendors)  dns.quad9.net
//   RDAP, the registries' public WHOIS, for the domain's age
//   PageSpeed Insights (PAGESPEED_API_KEY when set, as in audits.ts)
//
// The verdict is advice for the editor, not a guarantee:
//   danger   a blocklist or a known attack pattern matched: don't open it
//   caution  something to look at first (new domain, redirect, download…)
//   clear    none of the checks found anything

import { v, type Infer } from "convex/values";

// ─────────────────────────────────────────────────────────────────────────────
// Shapes (stored in safetyChecks, convex/schema.ts)
// ─────────────────────────────────────────────────────────────────────────────

export const safetyVerdict = v.union(v.literal("clear"), v.literal("caution"), v.literal("danger"));
const listState = v.union(v.literal("blocked"), v.literal("clear"), v.literal("unknown"));
export const safetyReason = v.object({
  level: v.union(v.literal("danger"), v.literal("caution"), v.literal("info")),
  text: v.string(),
});

/** What one finished check found. */
export const safetyResult = v.object({
  verdict: safetyVerdict,
  reasons: v.array(safetyReason),
  finalUrl: v.optional(v.string()),
  pageTitle: v.optional(v.string()),
  registeredAt: v.optional(v.number()),
  lists: v.object({ cloudflare: listState, quad9: listState }),
  hosts: v.array(v.string()), // other sites the page loads files from
  rendered: v.boolean(), // Google rendered it (screenshot and loaded hosts)
  screenshot: v.optional(v.string()), // data:image/… from Lighthouse
});

export type Verdict = Infer<typeof safetyVerdict>;
export type Reason = Infer<typeof safetyReason>;
export type ListState = Infer<typeof listState>;
export type SafetyResult = Infer<typeof safetyResult>;

export type SafetyIO = {
  fetch: typeof fetch;
  /** Quad9's DNS answer code for a name (0 = found, 3 = NXDOMAIN), or null when it didn't answer. */
  quad9: (name: string) => Promise<number | null>;
  pagespeedKey?: string;
  now: number;
};

const DAY = 86_400_000;
const NEW_DOMAIN_DAYS = 30;
const MAX_HTML = 3_000_000;
const MAX_SCRIPT = 2_000_000;
const MAX_SCRIPTS = 8;
const MAX_HOSTS = 25;
const MAX_SCREENSHOT = 200_000; // keeps a row well under Convex's 1 MB document limit
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const PAGESPEED = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

// ─────────────────────────────────────────────────────────────────────────────
// Hosts
// ─────────────────────────────────────────────────────────────────────────────

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

const bare = (host: string) => host.replace(/^www\./, "");

/** Same site: equal without "www.", or one is a subdomain of the other. */
export function sameSite(a: string, b: string): boolean {
  const x = bare(a);
  const y = bare(b);
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Page scan (raw HTML and script text; nothing is executed)
// ─────────────────────────────────────────────────────────────────────────────

const MINER = /coinhive|coin-hive\.com|cryptonight|webminepool|crypto-loot|coinimp|jsecoin|minero\.cc|webmine\.cz/i;
const CLIPBOARD = /navigator\.clipboard\.writeText|execCommand\(\s*["']copy["']/i;
const RUN_BOX = /(?:windows|win|⊞)\s*(?:key\s*)?\+\s*r\b/i;
const SHELL = /powershell|mshta|cmd(?:\.exe)?\s+\/c\b/i;
const CAPTCHA_WORDS = /\b(?:robot|human|captcha)\b/i;
const WALLET = /connect\s+(?:your\s+)?wallet|seed\s+phrase|recovery\s+phrase|claim\s+(?:your\s+)?(?:airdrop|tokens)/i;
const OBFUSCATED = /eval\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(|eval\(function\(p,a,c,k,e,[rd]\)/i;
const CARD_FIELD = /autocomplete=["']cc-number["']|name=["'](?:card[-_]?number|cardnumber|cc[-_]?num(?:ber)?|cvv|cvc)["']/i;
const PASSWORD = /<input[^>]+type=["']?password/i;
const PARKED =
  /domain\s+(?:is|may\s+be)\s+for\s+sale|buy\s+this\s+domain|this\s+domain\s+(?:is\s+)?parked|sedoparking|parkingcrew|bodis\.com|afternic\.com|dan\.com\/buy/i;
const SPAM = /\b(?:casino|slot\s+gacor|judi\s+online|viagra|cialis|porn|escort\s+service|payday\s+loans?|replica\s+watches)\b/gi;
const HIDDEN_LINKS =
  /<div[^>]+style=["'][^"']*(?:display:\s*none|left:\s*-\d{3,}px)[^"']*["'][^>]*>\s*(?:<a\s[^>]*>[^<]*<\/a>\s*){5,}/i;
const DOWNLOAD = /href=["']([^"']+\.(?:exe|msi|scr|apk|bat|cmd|ps1|vbs|jar|dmg|pkg|iso|appimage|deb))(?:\?[^"']*)?["']/gi;
const META_REFRESH = /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=['"]?([^"'>\s]+)/i;
const JS_REDIRECT =
  /(?:window|document|top|self)\.location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']|location\.replace\(\s*["'](https?:\/\/[^"']+)["']/gi;

function resolve(href: string, base: string): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

/** Visible text: scripts, styles and tags removed. */
function visibleText(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

/** Code-level traps, in the HTML or any script: crypto miners and fake-captcha "run this" tricks. */
export function scanCode(code: string): Reason[] {
  const reasons: Reason[] = [];
  const miner = code.match(MINER);
  if (miner) reasons.push({ level: "danger", text: `Contains crypto-mining code (${miner[0]}).` });
  // ClickFix: copies a command to the clipboard and tells the visitor to paste
  // it into the Run box. A copy button next to an install command is normal;
  // the Run-box instruction (or a fake "are you human" check) is not.
  if (CLIPBOARD.test(code) && (RUN_BOX.test(code) || (SHELL.test(code) && CAPTCHA_WORDS.test(code) && /verif/i.test(code)))) {
    reasons.push({
      level: "danger",
      text: "Fake “verify you are human” trick: it copies a command to the clipboard and tells visitors to run it.",
    });
  }
  return reasons;
}

export type HtmlScan = { reasons: Reason[]; title?: string; scripts: string[]; hosts: string[] };

/** Everything the raw HTML of `pageUrl` gives away. */
export function scanHtml(html: string, pageUrl: string): HtmlScan {
  const site = hostOf(pageUrl);
  const text = visibleText(html);
  const reasons: Reason[] = [];
  const add = (level: Reason["level"], message: string) => reasons.push({ level, text: message });

  if (WALLET.test(text)) add("caution", "Asks visitors to connect a crypto wallet or enter a recovery phrase.");
  if (CARD_FIELD.test(html)) add("caution", "Has a form asking for card details.");
  if (PARKED.test(html)) add("caution", "Looks like a parked or for-sale domain, not a finished site.");
  if (HIDDEN_LINKS.test(html)) add("caution", "Has a hidden block of links, typical of hacked sites selling SEO links.");
  const spam = [...new Set([...text.matchAll(SPAM)].map((m) => m[0].toLowerCase()))].slice(0, 3);
  if (spam.length) add("caution", `Spam keywords on the page: ${spam.join(", ")}.`);
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n");
  if (OBFUSCATED.test(inline)) add("caution", "Has obfuscated inline code (it decodes hidden text and runs it).");

  const downloads = [...html.matchAll(DOWNLOAD)]
    .map((m) => resolve(m[1], pageUrl))
    .filter((u): u is URL => !!u)
    .map((u) => `${decodeURIComponent(u.pathname.split("/").pop() ?? "")} (${bare(u.hostname)})`);
  const files = [...new Set(downloads)].slice(0, 3);
  if (files.length) add("caution", `Offers a download: ${files.join(", ")}. Don't run it.`);

  const away = new Set<string>();
  const refresh = html.match(META_REFRESH);
  const refreshTo = refresh ? resolve(refresh[1], pageUrl) : null;
  if (refreshTo && !sameSite(refreshTo.hostname, site)) away.add(refreshTo.hostname);
  for (const m of inline.matchAll(JS_REDIRECT)) {
    const to = resolve(m[1] ?? m[2], pageUrl);
    if (to && !sameSite(to.hostname, site)) away.add(to.hostname);
  }
  if (away.size) add("caution", `Has code that sends visitors to another site: ${[...away].slice(0, 3).join(", ")}.`);

  if (PASSWORD.test(html)) add("info", "Has a password field (a sign-in form).");

  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)]
    .map((m) => resolve(m[1], pageUrl))
    .filter((u): u is URL => !!u && (u.protocol === "https:" || u.protocol === "http:"))
    .map((u) => u.href);
  const frames = [...html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)]
    .map((m) => resolve(m[1], pageUrl))
    .filter((u): u is URL => !!u);
  const hosts = [...new Set([...scripts.map(hostOf), ...frames.map((u) => u.hostname.toLowerCase())])].filter(
    (h) => h && !sameSite(h, site),
  );

  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim().slice(0, 200) || undefined;
  return { reasons: [...reasons, ...scanCode(html)], title, scripts: [...new Set(scripts)], hosts };
}

// ─────────────────────────────────────────────────────────────────────────────
// Verdict
// ─────────────────────────────────────────────────────────────────────────────

const RANK = { danger: 0, caution: 1, info: 2 } as const;

export function verdictOf(reasons: Reason[]): Verdict {
  if (reasons.some((r) => r.level === "danger")) return "danger";
  if (reasons.some((r) => r.level === "caution")) return "caution";
  return "clear";
}

/** Most serious first, each message once. */
export function sortReasons(reasons: Reason[]): Reason[] {
  const seen = new Set<string>();
  return reasons
    .filter((r) => !seen.has(r.text) && seen.add(r.text))
    .sort((a, b) => RANK[a.level] - RANK[b.level]);
}

// ─────────────────────────────────────────────────────────────────────────────
// DNS blocklists
// ─────────────────────────────────────────────────────────────────────────────

/** A DNS query for `name` (type A) in wire format, base64url, for DoH's ?dns= (RFC 8484). */
export function dnsQuery(name: string): string {
  const bytes = [0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]; // id 0, recursion desired, one question
  for (const label of name.split(".").filter(Boolean)) {
    bytes.push(label.length, ...[...label].map((c) => c.charCodeAt(0) & 0x7f));
  }
  bytes.push(0, 0, 1, 0, 1); // end of name, type A, class IN
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The answer code of a DNS wire-format response, or null when it is too short to be one. */
export function dnsRcode(bytes: Uint8Array): number | null {
  return bytes.length >= 12 ? bytes[3] & 0x0f : null;
}

async function cloudflareA(io: SafetyIO, name: string, secure: boolean): Promise<{ status: number; ips: string[] } | null> {
  const endpoint = secure ? "https://security.cloudflare-dns.com/dns-query" : "https://cloudflare-dns.com/dns-query";
  try {
    const res = await io.fetch(`${endpoint}?name=${encodeURIComponent(name)}&type=A`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { Status?: number; Answer?: { type?: number; data?: string }[] };
    return {
      status: body.Status ?? -1,
      ips: (body.Answer ?? []).filter((a) => a.type === 1 && a.data).map((a) => a.data!),
    };
  } catch {
    return null;
  }
}

export type Lists = { cloudflare: ListState; quad9: ListState };

/**
 * Whether Cloudflare's malware filter (answers 0.0.0.0) or Quad9 (answers
 * "doesn't exist" for a name the plain resolver finds) blocks `host`, and
 * whether the name exists at all (null when the plain resolver didn't answer).
 */
export async function listCheck(io: SafetyIO, host: string): Promise<Lists & { exists: boolean | null }> {
  const [plain, secure, quad9] = await Promise.all([
    cloudflareA(io, host, false),
    cloudflareA(io, host, true),
    io.quad9(host).catch(() => null),
  ]);
  const resolves = !!plain && plain.status === 0 && plain.ips.length > 0;
  return {
    cloudflare: !secure ? "unknown" : secure.ips.includes("0.0.0.0") ? "blocked" : "clear",
    quad9: quad9 === null || !plain ? "unknown" : quad9 === 3 && resolves ? "blocked" : "clear",
    exists: !plain ? null : plain.status === 3 ? false : true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Domain age (RDAP)
// ─────────────────────────────────────────────────────────────────────────────

// Country domains whose registry answers RDAP but isn't in IANA's bootstrap
// file (checked 2026-11-30). .co, .gg, .ge, .de, .np publish none: unknown.
const IDENTITY_DIGITAL = "https://rdap.identitydigital.services/rdap/";
const EXTRA_RDAP: Record<string, string> = { me: IDENTITY_DIGITAL, io: IDENTITY_DIGITAL, sh: IDENTITY_DIGITAL, ac: IDENTITY_DIGITAL };

/** When the domain was registered, from its registry's RDAP; undefined when unknown (many country domains). */
export async function registeredAt(io: SafetyIO, host: string): Promise<number | undefined> {
  const labels = bare(host).split(".");
  if (labels.length < 2) return undefined;
  const tld = labels[labels.length - 1];
  // rdap.org redirects to the right registry but rate-limits: the last resort.
  let base = EXTRA_RDAP[tld] ?? "https://rdap.org/";
  try {
    const res = await io.fetch("https://data.iana.org/rdap/dns.json", { signal: AbortSignal.timeout(8000) });
    const bootstrap = (await res.json()) as { services?: [string[], string[]][] };
    const found = bootstrap.services?.find(([tlds]) => tlds.includes(tld))?.[1]?.[0];
    if (found) base = found.endsWith("/") ? found : `${found}/`;
  } catch {
    // Keep the fallback.
  }
  // "studio.example.com" is registered as example.com; "x.com.np" as x.com.np.
  const candidates = [labels.slice(-2).join("."), ...(labels.length > 2 ? [labels.slice(-3).join(".")] : [])];
  for (const name of candidates) {
    try {
      const res = await io.fetch(`${base}domain/${name}`, {
        headers: { accept: "application/rdap+json", "user-agent": UA },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { events?: { eventAction?: string; eventDate?: string }[] };
      const date = body.events?.find((e) => e.eventAction === "registration")?.eventDate;
      const time = date ? Date.parse(date) : NaN;
      if (Number.isFinite(time)) return time;
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// Loading the page as text
// ─────────────────────────────────────────────────────────────────────────────

async function readCapped(res: Response, cap: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < cap) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(size, cap));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, Math.min(c.length, all.length - at));
    all.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(all);
}

type ErrorLike = { name?: string; message?: string; code?: string; cause?: ErrorLike; errors?: ErrorLike[] };

/** The system error code somewhere in fetch's chain of causes ("ENOTFOUND", "CERT_HAS_EXPIRED"…). */
function errorCode(err: ErrorLike | undefined, depth = 0): string {
  if (!err || depth > 4) return "";
  return err.code || errorCode(err.cause, depth + 1) || errorCode(err.errors?.[0], depth + 1);
}

function loadError(err: unknown): string {
  const e = err as ErrorLike;
  const code = errorCode(e);
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "it took longer than 15 seconds to answer";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "the domain doesn't resolve";
  if (code === "ECONNREFUSED") return "the server refused the connection";
  if (code === "ECONNRESET") return "the server dropped the connection";
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return `its HTTPS certificate is invalid (${code})`;
  if (code) return `the connection failed (${code})`;
  return e?.message === "fetch failed" ? "the connection failed" : (e?.message ?? String(err)).slice(0, 160);
}

type Page = { hops: string[]; finalUrl: string; status?: number; html?: string; error?: string };

/** The page's HTML, following redirects by hand so every hop is known. */
async function loadPage(io: SafetyIO, start: string): Promise<Page> {
  const hops: string[] = [];
  let url = start;
  for (let i = 0; i < 8; i++) {
    hops.push(url);
    let res: Response;
    try {
      res = await io.fetch(url, {
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      return { hops, finalUrl: url, error: loadError(err) };
    }
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      const next = resolve(location, url);
      if (!next) return { hops, finalUrl: url, status: res.status, error: "it redirects to an invalid address" };
      url = next.href;
      continue;
    }
    try {
      return { hops, finalUrl: url, status: res.status, html: await readCapped(res, MAX_HTML) };
    } catch (err) {
      return { hops, finalUrl: url, status: res.status, error: loadError(err) };
    }
  }
  return { hops, finalUrl: url, error: "it redirects more than 8 times" };
}

async function loadScripts(io: SafetyIO, urls: string[]): Promise<string[]> {
  const texts = await Promise.all(
    urls.slice(0, MAX_SCRIPTS).map(async (url) => {
      try {
        const res = await io.fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(10_000) });
        return res.ok ? await readCapped(res, MAX_SCRIPT) : "";
      } catch {
        return "";
      }
    }),
  );
  return texts.filter(Boolean);
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendered by Google (PageSpeed Insights / Lighthouse)
// ─────────────────────────────────────────────────────────────────────────────

type Rendered = {
  finalUrl?: string;
  hosts: string[];
  screenshot?: string;
  asksNotifications: boolean;
  asksLocation: boolean;
  error?: string;
};

type LhAudit = { score?: number | null; details?: { data?: string; items?: { url?: string }[] } };
type PsiBody = {
  error?: { message?: string };
  lighthouseResult?: {
    finalDisplayedUrl?: string;
    finalUrl?: string;
    runtimeError?: { message?: string };
    audits?: Record<string, LhAudit | undefined>;
  };
};

/** "Lighthouse returned error: NO_FCP. The page did not paint any content. Please ensure…" → "NO_FCP. The page did not paint any content." */
function lighthouseError(message: string): string {
  return message
    .replace(/^Lighthouse returned error:\s*/i, "")
    .split(/\s+(?=Please|Make sure|Try)/)[0]
    .slice(0, 200);
}

export async function renderPage(io: SafetyIO, url: string, attempt = 1): Promise<Rendered> {
  const params = new URLSearchParams({ url, strategy: "desktop" });
  for (const c of ["performance", "best-practices"]) params.append("category", c);
  if (io.pagespeedKey) params.set("key", io.pagespeedKey);
  try {
    const res = await io.fetch(`${PAGESPEED}?${params.toString()}`, { signal: AbortSignal.timeout(120_000) });
    const body = (await res.json().catch(() => ({}))) as PsiBody;
    const lh = body.lighthouseResult;
    if (!res.ok || !lh) {
      // PageSpeed sometimes fails with a 500 ("Something went wrong"): once more.
      if (res.status >= 500 && attempt < 2) return renderPage(io, url, attempt + 1);
      const message = body.error?.message ?? `HTTP ${res.status}`;
      return { hosts: [], asksNotifications: false, asksLocation: false, error: lighthouseError(message) };
    }
    const audits = lh.audits ?? {};
    const hosts = [...new Set((audits["network-requests"]?.details?.items ?? []).map((i) => hostOf(i.url ?? "")))].filter(
      Boolean,
    );
    const shot = audits["final-screenshot"]?.details?.data;
    return {
      finalUrl: lh.finalDisplayedUrl ?? lh.finalUrl,
      hosts,
      screenshot: shot?.startsWith("data:image/") && shot.length < MAX_SCREENSHOT ? shot : undefined,
      asksNotifications: audits["notification-on-start"]?.score === 0,
      asksLocation: audits["geolocation-on-start"]?.score === 0,
      error: lh.runtimeError?.message ? lighthouseError(lh.runtimeError.message) : undefined,
    };
  } catch (err) {
    return { hosts: [], asksNotifications: false, asksLocation: false, error: loadError(err) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The whole check
// ─────────────────────────────────────────────────────────────────────────────

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const LIST_NAMES = { cloudflare: "Cloudflare's malware filter", quad9: "Quad9's threat blocklist" } as const;

export async function checkSite(url: string, io: SafetyIO): Promise<SafetyResult> {
  const site = hostOf(url);
  if (!site) throw new Error("Not a valid web address.");
  const reasons: Reason[] = [];
  const add = (level: Reason["level"], text: string) => reasons.push({ level, text });

  const [lists, registered, page, rendered] = await Promise.all([
    listCheck(io, site),
    registeredAt(io, site),
    loadPage(io, url),
    renderPage(io, url),
  ]);

  for (const key of ["cloudflare", "quad9"] as const) {
    if (lists[key] === "blocked") add("danger", `${LIST_NAMES[key]} blocks this domain as malicious.`);
    if (lists[key] === "unknown") add("info", `${LIST_NAMES[key]} didn't answer; this check is missing.`);
  }

  if (registered !== undefined) {
    const days = Math.max(0, Math.floor((io.now - registered) / DAY));
    if (days < NEW_DOMAIN_DAYS) {
      add("caution", `The domain is new: registered ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}.`);
    }
  }

  // The page as text.
  let scan: HtmlScan | null = null;
  if (page.error) {
    add("caution", `Couldn't load the site: ${lists.exists === false ? "the domain doesn't exist" : page.error}.`);
  } else {
    const finalHost = hostOf(page.finalUrl);
    if (!sameSite(finalHost, site)) add("caution", `Redirects to another site: ${finalHost}.`);
    if (page.finalUrl.startsWith("http://")) add("caution", "Doesn't use HTTPS.");
    if ((page.status ?? 0) >= 400) {
      add(
        "caution",
        page.status === 403 || page.status === 429
          ? `Answered HTTP ${page.status} to our check (some sites block automated visits).`
          : `Answered with an error (HTTP ${page.status}).`,
      );
    }
    scan = scanHtml(page.html ?? "", page.finalUrl);
    reasons.push(...scan.reasons);
    const scripts = await loadScripts(io, scan.scripts);
    if (scripts.length) {
      // HTML and scripts together: the clipboard code and the "press Win+R" text may live apart.
      reasons.push(...scanCode([page.html ?? "", ...scripts].join("\n")));
    }
  }

  // As Google rendered it.
  if (rendered.error) add("info", `Google couldn't render it (${rendered.error.replace(/\.$/, "")}), so there's no screenshot.`);
  if (rendered.finalUrl) {
    const renderedHost = hostOf(rendered.finalUrl);
    if (renderedHost && !sameSite(renderedHost, site)) add("caution", `After loading, the page moves to another site: ${renderedHost}.`);
  }
  if (rendered.asksNotifications) add("caution", "Asks for permission to send notifications as soon as it opens.");
  if (rendered.asksLocation) add("caution", "Asks for your location as soon as it opens.");

  // Every other site the page loads from, through the same blocklists.
  const finalHost = hostOf(page.finalUrl);
  const hosts = [
    ...new Set([...(sameSite(finalHost, site) ? [] : [finalHost]), ...rendered.hosts, ...(scan?.hosts ?? [])]),
  ].filter((h) => h && !sameSite(h, site));
  const checked = await mapLimit(hosts.slice(0, MAX_HOSTS), 6, async (h) => ({ host: h, lists: await listCheck(io, h) }));
  for (const { host, lists: l } of checked) {
    const by = (["cloudflare", "quad9"] as const).filter((k) => l[k] === "blocked").map((k) => LIST_NAMES[k]);
    if (by.length) add("danger", `Loads files from ${host}, which ${by.join(" and ")} blocks as malicious.`);
  }

  const sorted = sortReasons(reasons);
  return {
    verdict: verdictOf(sorted),
    reasons: sorted,
    finalUrl: rendered.finalUrl ?? (page.error ? undefined : page.finalUrl),
    pageTitle: scan?.title,
    registeredAt: registered,
    lists: { cloudflare: lists.cloudflare, quad9: lists.quad9 },
    hosts: hosts.slice(0, 40),
    rendered: !rendered.error && !!rendered.finalUrl,
    screenshot: rendered.screenshot,
  };
}
