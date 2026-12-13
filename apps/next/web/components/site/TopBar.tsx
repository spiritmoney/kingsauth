"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api.ts";
import { Mark } from "../ui.tsx";
import { useSession } from "./Session.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * The one top bar, on the landing page, the docs and the dashboard: the logo
 * (to the landing page), docs, dashboard and the theme. When a person is signed
 * in it adds their name, projects, add a passkey and sign out.
 */
export function TopBar() {
  const path = usePathname();
  const router = useRouter();
  const { me, config, set } = useSession();
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const [menu, setMenu] = useState(false);
  const docs = path === "/docs" || path.startsWith("/docs/");
  const dash = path === "/dashboard" || path.startsWith("/dashboard/");
  const [status, say] = useState("");

  useEffect(() => setHasPasskeys(!!config?.passkeys && !!window.PublicKeyCredential), [config?.passkeys]);

  async function signOut() {
    await api("POST", config?.demo ? "/dashboard/api/demo/sign-out" : "/api/auth/sign-out").catch(() => {});
    set(null);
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

  return (
    <header className="ka-topbar">
      <Link className="ka-logo" href="/" aria-label="kingsauth, home">
        <Mark width={18} />
        <span className="ka-logo-word">kingsauth</span>
      </Link>
      <nav id="site-nav" aria-label="Site">
        {docs ? (
          <button
            className="menu-button navlink"
            type="button"
            aria-expanded={menu}
            aria-controls="nav"
            onClick={() => setMenu(document.body.classList.toggle("nav-open"))}
          >
            menu
          </button>
        ) : null}
        <Link className="navlink" href="/docs" aria-current={docs ? "page" : undefined}>docs</Link>
        <Link className="navlink" href="/dashboard" aria-current={dash && path === "/dashboard" ? "page" : undefined}>dashboard</Link>
        {me ? (
          <>
            <span className="who">{me.name || me.email || "Signed in"}</span>
            {hasPasskeys ? <button type="button" className="navlink" onClick={addPasskey}>add a passkey</button> : null}
            <button type="button" className="navlink" onClick={signOut}>sign out</button>
          </>
        ) : null}
        <ThemeToggle />
      </nav>
      <span className="sr" role="status" aria-live="polite">{status}</span>
    </header>
  );
}
