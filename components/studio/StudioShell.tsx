"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAdmin, type AdminState } from "@/components/admin/useAdmin";
import { usePush, type Push } from "@/components/pwa/usePush";
import { ADMIN_APP_ORIGIN } from "@/lib/hosts";
import { PortalContext, TitleContext } from "./chrome";
import { Droplet } from "./Droplet";
import { useMedia } from "./hooks";
import { ArrowIcon, BellIcon, GearIcon, HomeIcon, LibraryIcon, MoonIcon, PlusIcon, QueueIcon, SunIcon } from "./icons";
import { useLiquid } from "./liquid";
import { SettingsSheet } from "./SettingsSheet";
import { setThemePref, syncThemeChrome, useTheme } from "./theme";
import { StudioToasts } from "./Toasts";
import { Skel } from "./ui";

// The Studio's frame: the top bar (the page's large title collapses into
// it), the floating tab bar (a left rail on wide screens), the settings sheet, the toasts and the admin gate. Pages render
// only for platform admins; a signed-out visitor goes to sign-in and comes
// back to the same address.

const PushContext = createContext<Push | null>(null);

/** This device's push switch (one usePush for the whole app: it re-saves the subscription on mount). */
export function useStudioPush() {
  return useContext(PushContext);
}

/** Runs usePush (admins only) and hands its state up, so the frame never remounts when the gate opens. */
function PushProbe({ onChange }: { onChange: (push: Push) => void }) {
  const { state, endpoint, busy, enable, disable } = usePush();
  const push = useMemo(() => ({ state, endpoint, busy, enable, disable }), [state, endpoint, busy, enable, disable]);
  useEffect(() => onChange(push), [push, onChange]);
  return null;
}

/** The Studio's addresses have no /studio prefix; strip it should a server render report the rewritten path. */
function studioPath(pathname: string | null) {
  const p = (pathname ?? "/").replace(/^\/studio(?=\/|$)/, "") || "/";
  return p;
}

const TABS = [
  { href: "/", label: "Home", Icon: HomeIcon },
  { href: "/queue", label: "Queue", Icon: QueueIcon },
  { href: "/create", label: "Create", Icon: PlusIcon },
  { href: "/library", label: "Library", Icon: LibraryIcon },
  { href: "/reminders", label: "Reminders", Icon: BellIcon },
] as const;

/**
 * Where the nav is the left glass rail: wide, and tall enough to hold the rail
 * (about 550px of it with the four tabs; they shrink towards 48px each, so a
 * 540px window still fits it). Shorter screens, such as a large phone in
 * landscape, keep the capsule and the full top bar. The rail's CSS block in
 * app/studio/studio.css uses the same query.
 */
const RAIL = "(min-width: 900px) and (min-height: 540px)";

function isCurrent(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

/**
 * A tooltip for an icon-only control: it shows on hover (after a beat) and on
 * keyboard focus. The control's own aria-label carries the name, so the tip
 * is hidden from assistive tech. It sits beside the control, never inside it
 * (the liquid controls clip their own overflow).
 */
function Tip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <span className="st-tipw">
      {children}
      <span className="st-tip" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}

/**
 * The floating capsule (phones) or the left glass rail (RAIL screens): the
 * crow on top of the rail, the tabs with the droplet on the current page, the
 * glossy Create, and on the rail the quieter app actions under a hairline.
 * The tabs stay direct children of the nav: the droplet looks for them there.
 */
function TabBar({
  path,
  admin,
  barRef,
  adminHref,
  onSettings,
}: {
  path: string;
  admin: boolean;
  barRef: React.RefObject<HTMLElement | null>;
  adminHref: string;
  onSettings: () => void;
}) {
  const desk = useMedia(RAIL);
  const waiting = useQuery(api.social.waitingCount, admin ? {} : "skip") ?? 0;
  return (
    <nav ref={barRef} className="st-tabbar" aria-label="Studio">
      <Droplet track={barRef} active={path} axis={desk ? "y" : "x"} className="st-tab-drop" />
      <Link href="/" className="st-dock-mark" aria-label="Studio home" tabIndex={desk ? 0 : -1}>
        <span className="st-crow" aria-hidden="true" />
      </Link>
      {TABS.map(({ href, label, Icon }) => {
        const current = isCurrent(path, href) ? "page" : undefined;
        if (href === "/create") {
          return (
            <Tip key={href} text={label}>
              <Link href={href} className="st-tab-create" aria-current={current} aria-label={label} data-drop-skip="">
                <Icon />
              </Link>
            </Tip>
          );
        }
        const count = href === "/queue" ? waiting : 0;
        return (
          <Link key={href} href={href} className="st-tab" aria-current={current}>
            <span className="st-tab-ic">
              <Icon />
              {count > 0 && (
                <span className="st-tab-count" aria-hidden="true">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </span>
            <span className="st-tab-label">{label}</span>
            {count > 0 && <span className="sr-only">, {count} waiting</span>}
          </Link>
        );
      })}
      <div className="st-dock-foot">
        <ThemeButton className="st-icon-btn is-plain" />
        <SettingsButton className="st-icon-btn is-plain" onOpen={onSettings} disabled={!admin} />
        <Tip text="Admin">
          <a className="st-icon-btn is-plain" href={`${adminHref}/dashboard`} target="_blank" rel="noopener noreferrer" aria-label="Admin, opens in a new tab">
            <ArrowIcon />
          </a>
        </Tip>
      </div>
    </nav>
  );
}

const noSubscribe = () => () => {};

/** The admin app's address from here: localhost next to studio.localhost, else production. */
function adminOrigin() {
  const { hostname, port, protocol } = window.location;
  return hostname === "studio.localhost" ? `${protocol}//localhost${port ? `:${port}` : ""}` : ADMIN_APP_ORIGIN;
}

/** Signed out of Clerk (the session ended while the app was open): to sign-in, then back here. */
function useSignedOutRedirect() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (!isLoaded || isSignedIn) return;
    const back = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/sign-in?redirect_url=${encodeURIComponent(back)}`);
  }, [isLoaded, isSignedIn]);
}

/**
 * Scrolling: the top bar's glass and small title fade in as the large title
 * passes under it, the large title stretches on overscroll, and the tab bar
 * compacts while scrolling down (the capsule only). Written straight to the elements.
 */
function useScrollChrome(glass: React.RefObject<HTMLElement | null>, small: React.RefObject<HTMLElement | null>, bar: React.RefObject<HTMLElement | null>, path: string) {
  useEffect(() => {
    let last = window.scrollY;
    let raf = 0;
    const run = () => {
      raf = 0;
      const y = window.scrollY;
      glass.current?.style.setProperty("opacity", Math.min(1, Math.max(0, y / 36)).toFixed(3));
      const large = document.querySelector<HTMLElement>(".st-main [data-large-title]");
      // The small title appears once the large one has gone under the bar.
      const gone = large ? Math.min(1, Math.max(0, (y - (large.offsetTop + large.offsetHeight - 70)) / 18)) : Math.min(1, Math.max(0, (y - 34) / 18));
      small.current?.style.setProperty("opacity", gone.toFixed(3));
      small.current?.style.setProperty("transform", `translate3d(0,${((1 - gone) * 6).toFixed(2)}px,0)`);
      large?.style.setProperty("transform", y < 0 ? `scale(${(1 + Math.min(0.12, -y / 600)).toFixed(4)})` : "");
      const b = bar.current;
      if (b) {
        const desk = window.matchMedia(RAIL).matches;
        if (desk || y < 60 || y < last - 6) b.classList.remove("is-compact");
        else if (y > last + 6 && y > 120) b.classList.add("is-compact");
      }
      if (Math.abs(y - last) > 6) last = y;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [glass, small, bar, path]);
}

function ThemeButton({ className = "st-icon-btn" }: { className?: string }) {
  const theme = useTheme();
  const dark = theme === "dark";
  return (
    <Tip text={dark ? "Light mode" : "Dark mode"}>
      <button
        type="button"
        className={className}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setThemePref(dark ? "light" : "dark", { x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
      >
        {dark ? <SunIcon /> : <MoonIcon />}
      </button>
    </Tip>
  );
}

/** Settings: disabled until the visitor is known to be an admin. */
function SettingsButton({ className = "st-icon-btn", onOpen, disabled }: { className?: string; onOpen: () => void; disabled: boolean }) {
  return (
    <Tip text="Settings">
      <button type="button" className={className} aria-label="Settings" onClick={onOpen} disabled={disabled}>
        <GearIcon />
      </button>
    </Tip>
  );
}

export function StudioShell({ children }: { children: ReactNode }) {
  const path = studioPath(usePathname());
  const admin = useAdmin();
  const [settings, setSettings] = useState(false);
  const openSettings = () => setSettings(true);
  const admins = useSyncExternalStore(noSubscribe, adminOrigin, () => ADMIN_APP_ORIGIN);
  useSignedOutRedirect();
  const isAdmin = admin.kind === "admin";
  const [push, setPush] = useState<Push | null>(null);
  const [title, setTitle] = useState("");
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const small = useRef<HTMLParagraphElement>(null);
  const bar = useRef<HTMLElement>(null);
  useLiquid(root);
  useScrollChrome(glass, small, bar, path);
  useEffect(() => syncThemeChrome(), []);

  return (
    <PushContext.Provider value={isAdmin ? push : null}>
      <TitleContext.Provider value={setTitle}>
        <PortalContext.Provider value={portal}>
          <div className="st" ref={root}>
            {/* The nav comes before the page: the keyboard and VoiceOver can jump past it. */}
            <a
              href="#st-main"
              className="st-skip"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("st-main")?.focus();
              }}
            >
              Skip to content
            </a>
              {/* Phones: crow + Studio, the small title, the theme and Settings buttons. With the rail only the small title; the rail carries the rest. */}
              <header className="st-top">
                <div ref={glass} className="st-top-glass" aria-hidden="true" />
                <div className="st-top-in">
                  <Link href="/" className="st-brand" aria-label="Studio home">
                    <span className="st-crow" aria-hidden="true" />
                    <span>Studio</span>
                  </Link>
                  <p ref={small} className="st-top-title" aria-hidden="true">
                    {title}
                  </p>
                  <div className="st-top-actions">
                    <ThemeButton />
                    <SettingsButton onOpen={openSettings} disabled={!isAdmin} />
                  </div>
                </div>
              </header>
              {/* Before the page in the focus order: on wide screens the rail is the app's sidebar. */}
              <TabBar path={path} admin={isAdmin} barRef={bar} adminHref={admins} onSettings={openSettings} />
              <main id="st-main" className="st-main" tabIndex={-1}>{isAdmin ? children : admin.kind === "loading" ? <ShellSkeleton /> : <AccessNotice state={admin} />}</main>
              {isAdmin && <SettingsSheet open={settings} onClose={() => setSettings(false)} adminOrigin={admins} />}
              {isAdmin && <PushProbe onChange={setPush} />}
              <StudioToasts />
              <div ref={setPortal} className="st-portal" />
          </div>
        </PortalContext.Provider>
      </TitleContext.Provider>
    </PushContext.Provider>
  );
}

function ShellSkeleton() {
  return (
    <div className="st-stack-lg" aria-busy="true" aria-label="Loading">
      <div className="st-head">
        <Skel className="st-skel-text" style={{ width: 120 }} />
        <Skel className="st-skel-title" />
      </div>
      <div className="st-bento">
        <Skel className="st-span-2" style={{ height: 180, borderRadius: 28 }} />
        <Skel style={{ height: 132, borderRadius: 28 }} />
        <Skel style={{ height: 132, borderRadius: 28 }} />
      </div>
    </div>
  );
}

function AccessNotice({ state }: { state: Exclude<AdminState, { kind: "admin" | "loading" }> }) {
  const copy =
    state.kind === "no-session"
      ? { title: "Session not accepted.", body: "You're signed in, but the database did not accept the session. Sign out and in again; if it persists, check the Clerk JWT template \"convex\"." }
      : state.kind === "not-synced"
        ? { title: "Almost there.", body: "Your account hasn't reached the database yet. Refresh in a moment." }
        : { title: "No access.", body: `The Studio is for platform admins, and ${state.email} isn't one.` };
  return (
    <div className="st-stack-lg st-in">
      <header className="st-head">
        <p className="st-eyebrow">Studio</p>
        <h1 className="st-h1" data-large-title="">
          {copy.title}
        </h1>
      </header>
      <p className="st-lede">{copy.body}</p>
    </div>
  );
}
