"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export interface Person { id: string; email: string; name: string }
export interface Config { demo: boolean; kingschat: boolean; passkeys: boolean; paymentsLive: boolean; invitationPage: string; missing: string[] }

interface Session {
  me: Person | null;
  config: Config | null;
  set: (me: Person | null, config?: Config) => void;
}
const Ctx = createContext<Session>({ me: null, config: null, set() {} });
export const useSession = () => useContext(Ctx);

const HINT = "ka-session";

/**
 * Who is signed in, for the top bar on every page. Pages outside the dashboard
 * are plain static files, so they cannot know. A small hint in this browser
 * ("a session was open here") decides whether to ask the server; people who
 * have never signed in cost it no request at all.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Person | null>(null);
  const [config, setConfig] = useState<Config | null>(null);

  const set = useCallback((next: Person | null, c?: Config) => {
    setMe(next);
    if (c) setConfig(c);
    try { if (next) localStorage.setItem(HINT, "1"); else localStorage.removeItem(HINT); } catch { /* not kept */ }
  }, []);

  useEffect(() => {
    let hint = false;
    try { hint = localStorage.getItem(HINT) === "1"; } catch { /* no storage */ }
    if (!hint || location.pathname.startsWith("/dashboard")) return; // the dashboard seeds it itself
    fetch("/dashboard/api/me").then((r) => r.json()).then((j) => set(j.user ?? null, j.config)).catch(() => {});
  }, [set]);

  const value = useMemo(() => ({ me, config, set }), [me, config, set]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
