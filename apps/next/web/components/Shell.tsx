"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { useSession, type Config, type Person } from "./site/Session.tsx";
import { Breadcrumbs, Drawer, ProjectSwitcher, SidebarGroups, Skeleton, ToastProvider } from "./ds/index.tsx";

export type { Config, Person };
export interface Reveal { projectId: string; key: string; name: string }
export interface ProjectSummary { id: string; name: string; plan: "free" | "pro"; disabled: boolean; role: string; usage: { month: string; count: number; included: number } }

interface Ctx {
  config: Config;
  me: Person | null;
  /** Reads who is signed in again, after signing in or out. */
  refreshMe: () => Promise<Person | null>;
  /** Tells screen reader users what just happened. */
  say: (text: string) => void;
  reveal: Reveal | null;
  setReveal: (r: Reveal | null) => void;
  /** The person's projects: null while loading. */
  projects: ProjectSummary[] | null;
  reloadProjects: () => void;
  /** The name shown for the project in the breadcrumbs, when it is known. */
  crumbName: (id: string) => string | undefined;
}
const Dashboard = createContext<Ctx | null>(null);
export const useDashboard = () => useContext(Dashboard)!;

/** Sets the page title, which the screens change as the project changes. */
export function useTitle(title: string) {
  useEffect(() => { document.title = (title ? title + " · " : "") + "KingsAuth dashboard"; }, [title]);
}

const tabs = [
  { slug: "", label: "Overview" },
  { slug: "keys", label: "API keys" },
  { slug: "usage", label: "Usage" },
  { slug: "plan", label: "Plan" },
  { slug: "team", label: "Team" },
  { slug: "settings", label: "Settings" },
];
export const tabLabel = (slug: string) => tabs.find((t) => t.slug === slug)?.label ?? "";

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
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [menu, setMenu] = useState(false);
  const first = useRef(true);
  const { set } = session;

  useEffect(() => { set(initialMe, config); setSeeded(true); }, [set, initialMe, config]);
  useEffect(() => { document.body.classList.toggle("has-demo-band", config.demo); return () => document.body.classList.remove("has-demo-band"); }, [config.demo]);
  // After moving to another screen, focus the page and start at the top, as a new page would.
  useEffect(() => {
    setMenu(false);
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
  const [version, setVersion] = useState(0);
  const reloadProjects = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    if (!me) { setProjects(null); return; }
    api("GET", "/dashboard/api/projects").then((r) => setProjects(r.projects), () => setProjects([]));
  }, [me, version]);
  const crumbName = useCallback((id: string) => projects?.find((p) => p.id === id)?.name, [projects]);

  const value = useMemo(() => ({ config, me, refreshMe, say, reveal, setReveal, projects, reloadProjects, crumbName }), [config, me, refreshMe, say, reveal, projects, reloadProjects, crumbName]);

  const m = /^\/dashboard\/projects\/([^/]+)(?:\/([^/]+))?/.exec(path);
  const projectId = m?.[1];
  const tab = m?.[2] ?? "";
  const base = projectId ? `/dashboard/projects/${projectId}` : "";
  const groups = projectId
    ? [
        { title: "Project", items: [{ label: "Overview", href: base }, { label: "API keys", href: base + "/keys" }, { label: "Usage", href: base + "/usage" }] },
        { title: "Manage", items: [{ label: "Plan", href: base + "/plan" }, { label: "Team", href: base + "/team" }, { label: "Settings", href: base + "/settings" }] },
      ]
    : [{ title: "Dashboard", items: [{ label: "All projects", href: "/dashboard" }] }];
  const current = projectId ? (tab ? `${base}/${tab}` : base) : "/dashboard";
  const switcher = (
    <ProjectSwitcher
      projects={(projects ?? []).map((p) => ({ id: p.id, name: p.name, href: `/dashboard/projects/${p.id}` }))}
      current={projectId}
      footer={<Link className="switcher-new" href="/dashboard?new=1">New project</Link>}
    />
  );
  const sidebar = (onNavigate?: () => void) => (
    <>
      {projects === null ? <Skeleton height={44} /> : switcher}
      <SidebarGroups groups={groups} current={current} label="Dashboard" onNavigate={onNavigate} />
    </>
  );

  const crumbs = [{ label: "Dashboard", href: "/dashboard" }, ...(projectId ? [{ label: crumbName(projectId) ?? "Project", href: tab ? base : undefined }, ...(tab ? [{ label: tabLabel(tab) || tab }] : [])] : [])];
  if (path.startsWith("/dashboard/accept-invitation")) crumbs.splice(1, 0, { label: "Invitation" });

  return (
    <Dashboard.Provider value={value}>
      <ToastProvider>
        <div className={"dash-app" + (me ? " signed-in" : "")}>
          {me ? <aside className="dash-side desktop-only" aria-label="Dashboard menu">{sidebar()}</aside> : null}
          <main id="content" tabIndex={-1} className="dash">
            {me ? (
              <div className="dash-head">
                <button type="button" className="ka-btn ka-btn-ghost phone-only" aria-haspopup="dialog" onClick={() => setMenu(true)} id="dash-menu">Menu</button>
                <Breadcrumbs items={crumbs} />
              </div>
            ) : null}
            {children}
          </main>
        </div>
        <Drawer open={menu && !!me} onClose={() => setMenu(false)} title="Dashboard menu" header={<span className="drawer-word">Dashboard</span>}>
          {sidebar(() => setMenu(false))}
        </Drawer>
        <div id="status" className="sr" role="status" aria-live="polite">{status}</div>
        {config.demo ? (
          <div className="demo-band" id="demo-band" role="note">
            <strong>Demo data</strong>
            <span>Made up for you to look around. Nothing is real, and it resets when the server restarts.</span>
          </div>
        ) : null}
      </ToastProvider>
    </Dashboard.Provider>
  );
}
