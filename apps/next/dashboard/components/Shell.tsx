"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "./api.ts";
import { Mark } from "./ui.tsx";

export interface Config { demo: boolean; kingschat: boolean; passkeys: boolean; paymentsLive: boolean; invitationPage: string; missing: string[] }
export interface Person { id: string; email: string; name: string }
export interface Reveal { projectId: string; key: string; name: string }

interface Ctx {
  config: Config;
  me: Person | null;
  /** Reads who is signed in again, after signing in or out. */
  refreshMe: () => Promise<Person | null>;
  signOut: () => Promise<void>;
  /** Tells screen reader users what just happened. */
  say: (text: string) => void;
  reveal: Reveal | null;
  setReveal: (r: Reveal | null) => void;
}
const Dashboard = createContext<Ctx | null>(null);
export const useDashboard = () => useContext(Dashboard)!;

/** Sets the page title, which the screens change as the project changes. */
export function useTitle(title: string) {
  useEffect(() => { document.title = (title ? title + " · " : "") + "KingsAuth dashboard"; }, [title]);
}

function ThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.dataset.theme === "light"), []);
  return (
    <button
      type="button"
      className="navlink"
      id="theme"
      aria-label={light ? "Switch to the dark theme" : "Switch to the light theme"}
      onClick={() => {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem("ka-theme", next); } catch { /* not kept */ }
        setLight(!light);
      }}
    >
      {light ? "dark" : "light"}
    </button>
  );
}

export function Shell({ config, initialMe, children }: { config: Config; initialMe: Person | null; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<Person | null>(initialMe);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [status, setStatus] = useState("");
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  useEffect(() => setHasPasskeys(config.passkeys && !!window.PublicKeyCredential), [config.passkeys]);
  useEffect(() => { document.body.classList.toggle("has-demo-band", config.demo); }, [config.demo]);
  // After moving to another screen, focus the page and start at the top, as a new page would.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    main.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [path]);

  const say = useCallback((text: string) => { setStatus(""); setTimeout(() => setStatus(text), 30); }, []);
  const refreshMe = useCallback(async () => {
    const user = (await api("GET", "/dash/me")).user as Person | null;
    setMe(user);
    return user;
  }, []);
  const signOut = useCallback(async () => {
    await api("POST", config.demo ? "/dash/demo/sign-out" : "/api/auth/sign-out").catch(() => {});
    setMe(null);
    setReveal(null);
    router.replace("/");
    router.refresh();
  }, [config.demo, router]);

  async function addPasskey() {
    try {
      const { options } = await api("POST", "/api/auth/passkey/register/options", {});
      const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) }) as PublicKeyCredential;
      await api("POST", "/api/auth/passkey/register/verify", { credential: credential.toJSON() });
      say("Passkey added. You can use it to sign in.");
      alert("Passkey added. You can use it to sign in next time.");
    } catch (e) { alert(e instanceof ApiError ? e.message : "The passkey was not added."); }
  }

  return (
    <Dashboard.Provider value={{ config, me, refreshMe, signOut, say, reveal, setReveal }}>
      <a className="skip" href="#main">Skip to the content</a>
      <header className="ka-topbar">
        <Link className="ka-logo" href="/" aria-label="kingsauth, projects">
          <Mark width={18} />
          <span className="ka-logo-word">kingsauth</span>
        </Link>
        <nav id="nav" aria-label="Account">
          {me ? (
            <>
              <span className="who">{me.name || me.email || "Signed in"}</span>
              <Link className="navlink" href="/" aria-current={path === "/" ? "page" : undefined}>projects</Link>
              {hasPasskeys ? <button type="button" className="navlink" onClick={addPasskey}>add a passkey</button> : null}
              <button type="button" className="navlink" onClick={signOut}>sign out</button>
            </>
          ) : null}
          <ThemeToggle />
        </nav>
      </header>
      <main id="main" tabIndex={-1} ref={main}>{children}</main>
      <div id="status" className="sr" role="status" aria-live="polite">{status}</div>
      {config.demo ? (
        <div className="demo-band" id="demo-band" role="note">
          <strong>Demo data</strong>
          <span>Made up for you to look around. Nothing is real, and it resets when the server restarts.</span>
        </div>
      ) : null}
    </Dashboard.Provider>
  );
}
