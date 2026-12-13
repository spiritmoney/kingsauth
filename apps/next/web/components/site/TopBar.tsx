"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api.ts";
import { Drawer, SidebarGroups, VersionBadge } from "../ds/index.tsx";
import { Mark } from "../ui.tsx";
import { AskAIButton } from "./AskAI.tsx";
import { useSearch } from "./SearchProvider.tsx";
import { useSession } from "./Session.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

export type NavGroup = { title: string; items: { label: string; href: string; src: string }[] };
export const GITHUB = "https://github.com/spiritmoney/kingsauth";

/**
 * The one top bar, on the landing page, the docs and the dashboard. On a
 * desktop: logo, docs, features, dashboard, search, GitHub, theme and a Sign in
 * button. On a phone: the logo and a menu button that opens a side drawer.
 * In the docs it also has Ask AI and the version, and the drawer carries the
 * docs menu. When someone is signed in it shows their name and sign out.
 */
export function TopBar({ groups, version }: { groups: NavGroup[]; version: string }) {
  const path = usePathname();
  const router = useRouter();
  const search = useSearch();
  const { me, config, set } = useSession();
  const [menu, setMenu] = useState(false);
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const [status, say] = useState("");
  const docs = path === "/docs" || path.startsWith("/docs/");
  const dash = path === "/dashboard" || path.startsWith("/dashboard/");
  const current = groups.flatMap((g) => g.items).find((i) => i.href === path);

  useEffect(() => setHasPasskeys(!!config?.passkeys && !!window.PublicKeyCredential), [config?.passkeys]);
  useEffect(() => setMenu(false), [path]);

  async function signOut() {
    await api("POST", config?.demo ? "/dashboard/api/demo/sign-out" : "/api/auth/sign-out").catch(() => {});
    set(null);
    setMenu(false);
    if (dash) { router.replace("/dashboard"); router.refresh(); }
  }
  async function addPasskey() {
    try {
      const { options } = await api("POST", "/api/auth/passkey/register/options", {});
      const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) }) as PublicKeyCredential;
      await api("POST", "/api/auth/passkey/register/verify", { credential: credential.toJSON() });
      say("Passkey added. You can use it to sign in.");
      alert("Passkey added. You can use it to sign in next time.");
    } catch (e) { alert(e instanceof ApiError ? e.message : "The passkey was not added."); }
  }

  const account = me ? (
    <>
      <span className="who">{me.name || me.email || "Signed in"}</span>
      {hasPasskeys ? <button type="button" className="navlink" onClick={addPasskey}>add a passkey</button> : null}
      <button type="button" className="navlink" onClick={signOut}>sign out</button>
    </>
  ) : null;

  return (
    <header className="ka-topbar">
      <Link className="ka-logo" href="/" aria-label="kingsauth, home">
        <Mark width={18} />
        <span className="ka-logo-word">kingsauth</span>
      </Link>

      <nav id="site-nav" className="desktop-only" aria-label="Site">
        <Link className="navlink" href="/docs" aria-current={docs ? "page" : undefined}>docs</Link>
        <Link className="navlink" href="/#features">features</Link>
        <Link className="navlink" href="/dashboard" aria-current={dash ? "page" : undefined}>dashboard</Link>
        <button type="button" className="navlink search-btn" onClick={search.open} aria-label="Search the docs" aria-keyshortcuts="Control+K Meta+K">
          search <span className="ka-kbd" aria-hidden="true">⌘K</span>
        </button>
        {docs ? <AskAIButton markdownPath={current ? `/docs/${current.src}` : undefined} /> : null}
        {docs ? <VersionBadge version={version} href="/docs/release/mvp-report" /> : null}
        <a className="navlink" href={GITHUB} rel="noopener">github</a>
        <ThemeToggle />
        {me ? account : <Link className="ka-btn" href="/dashboard">Sign in</Link>}
      </nav>

      <button type="button" className="phone-only ka-btn ka-btn-ghost menu-open" aria-label="Open the menu" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(true)}>menu</button>
      <Drawer open={menu} onClose={() => setMenu(false)} title="Menu" header={<Link className="ka-logo" href="/" aria-label="kingsauth, home" onClick={() => setMenu(false)}><Mark width={18} /><span className="drawer-word">kingsauth</span></Link>}>
        <Link className="ka-btn ka-btn-ghost drawer-link" href="/docs" onClick={() => setMenu(false)}>docs</Link>
        <Link className="ka-btn ka-btn-ghost drawer-link" href="/#features" onClick={() => setMenu(false)}>features</Link>
        <Link className="ka-btn ka-btn-ghost drawer-link" href="/dashboard" onClick={() => setMenu(false)}>dashboard</Link>
        <button type="button" className="ka-btn ka-btn-ghost drawer-link" onClick={() => { setMenu(false); search.open(); }}>search</button>
        <a className="ka-btn ka-btn-ghost drawer-link" href={GITHUB} rel="noopener">github</a>
        <ThemeToggle drawer />
        {me ? <div className="drawer-account">{account}</div> : <Link className="ka-btn" href="/dashboard" onClick={() => setMenu(false)}>Sign in</Link>}
        {docs ? (
          <div className="drawer-docs">
            <span className="ka-label">Docs</span>
            <SidebarGroups groups={groups} current={current?.href} onNavigate={() => setMenu(false)} />
          </div>
        ) : null}
      </Drawer>
      <span className="sr" role="status" aria-live="polite">{status}</span>
    </header>
  );
}
