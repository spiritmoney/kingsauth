"use client";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { useSession, type Config, type Person } from "./site/Session.tsx";

export type { Config, Person };
export interface Reveal { projectId: string; key: string; name: string }

interface Ctx {
  config: Config;
  me: Person | null;
  /** Reads who is signed in again, after signing in or out. */
  refreshMe: () => Promise<Person | null>;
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

/**
 * The dashboard's state: its settings and who is signed in. The server reads
 * both for every request and hands them in; the shared top bar learns them from
 * here too, so it can show the person's name and the sign-out button.
 */
export function Shell({ config, initialMe, children }: { config: Config; initialMe: Person | null; children: ReactNode }) {
  const path = usePathname();
  const session = useSession();
  const [seeded, setSeeded] = useState(false);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [status, setStatus] = useState("");
  const first = useRef(true);
  const { set } = session;

  useEffect(() => { set(initialMe, config); setSeeded(true); }, [set, initialMe, config]);
  useEffect(() => { document.body.classList.toggle("has-demo-band", config.demo); return () => document.body.classList.remove("has-demo-band"); }, [config.demo]);
  // After moving to another screen, focus the page and start at the top, as a new page would.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.getElementById("content")?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [path]);

  // Until the shared state has been given the server's answer, use the server's answer.
  const me = seeded ? session.me : initialMe;
  const say = useCallback((text: string) => { setStatus(""); setTimeout(() => setStatus(text), 30); }, []);
  const refreshMe = useCallback(async () => {
    const user = (await api("GET", "/dashboard/api/me")).user as Person | null;
    set(user, config);
    return user;
  }, [set, config]);

  return (
    <Dashboard.Provider value={{ config, me, refreshMe, say, reveal, setReveal }}>
      <main id="content" tabIndex={-1} className="dash">{children}</main>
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
