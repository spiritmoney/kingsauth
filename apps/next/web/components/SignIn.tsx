"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "kingsauth/client";
import { api } from "./api.ts";

// Made on first use: the page is also rendered on the server, where there is no address to default to.
let shared: ReturnType<typeof createClient> | undefined;
const getClient = () => (shared ??= createClient());
import { useDashboard, useTitle } from "./Shell.tsx";
import { Button, ErrorBox, Field, Input, Mark } from "./ui.tsx";
import { MockupCard } from "./ds/index.tsx";

/** The system's sign-in card. In demo mode there is one button; otherwise KingsChat first (when set up), then email and passkeys. */
export function SignIn() {
  useTitle("Sign in");
  const { config } = useDashboard();
  if (config.missing.length) return <NotSetUp missing={config.missing} />;
  return (
    <div className="signin">
      <div className="auth">{config.demo ? <DemoCard /> : <RealCard />}</div>
      <aside className="signin-panel" aria-label="About the dashboard">
        <p className="ka-label">KingsAuth dashboard</p>
        <h2>Authentication for the kingdom.</h2>
        <p>Manage the projects that use KingsAuth wallets: your keys, your usage and your plan.</p>
        <ul>
          <li>Make a project and copy its key.</li>
          <li>See this month&apos;s wallet transactions.</li>
          <li>Invite your team and give each person a role.</li>
        </ul>
        <MockupCard title="dashboard / overview">
          <div className="ka-mock-row"><span>Transactions this month</span><b>412 / 1,000</b></div>
          <div className="ka-mock-row"><span>Active keys</span><b>2</b></div>
          <div className="ka-mock-row"><span>Plan</span><b>Free</b></div>
        </MockupCard>
      </aside>
    </div>
  );
}

function NotSetUp({ missing }: { missing: string[] }) {
  return (
    <div className="auth">
      <div className="ka-card">
        <Mark width={32} label />
        <h1 className="ka-card-title">Not set up yet</h1>
        <p className="ka-card-text">This dashboard needs a few settings before people can sign in. Still missing:</p>
        <p><code id="missing-settings">{missing.join(", ")}</code></p>
        <span className="ka-hint">For a look around with made-up data, set KINGSAUTH_DEMO=1 instead. See apps/next/README.md.</span>
      </div>
    </div>
  );
}

function DemoCard() {
  const router = useRouter();
  const { refreshMe, say } = useDashboard();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="ka-card">
      <Mark width={32} label />
      <span className="ka-label">Demo</span>
      <h1 className="ka-card-title">Sign in</h1>
      <p className="ka-card-text">Projects, keys, usage and plans for what KingsAuth hosts.</p>
      <ErrorBox id="auth-error" message={error} />
      <Button primary block id="demo-sign-in" disabled={busy} onClick={async () => {
        setError(""); setBusy(true);
        try {
          await api("POST", "/dashboard/api/demo/sign-in", {});
          await refreshMe();
          say("Signed in as the demo user.");
          router.replace("/dashboard");
          router.refresh();
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>Continue as demo user</Button>
      <span className="ka-hint">This is a demo. The projects, keys and usage you see are made up, and anyone can open it.</span>
    </div>
  );
}

function RealCard() {
  const router = useRouter();
  const { config, refreshMe, say } = useDashboard();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const kc = config.kingschat;
  const [pk, setPk] = useState(false);
  useEffect(() => setPk(config.passkeys && !!window.PublicKeyCredential), [config.passkeys]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setBusy(true);
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email")).trim();
    const password = String(fd.get("password"));
    try {
      const { error } = mode === "up"
        ? await getClient().signUp.email({ email, password, name: String(fd.get("name")).trim() })
        : await getClient().signIn.email({ email, password });
      if (error) throw new Error(error.message);
      await refreshMe();
      say(mode === "up" ? "Account created." : "Signed in.");
      router.replace("/dashboard");
      router.refresh();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function passkeySignIn() {
    setError("");
    try {
      const { error } = await getClient().signIn.passkey();
      if (error) {
        if (error.code !== "passkey_cancelled") setError(error.message);
        return;
      }
      await refreshMe();
      router.replace("/dashboard");
      router.refresh();
    } catch { setError("The passkey was not used. Try again, or sign in with your password."); }
  }

  const tab = (id: "in" | "up", label: string) => (
    <button type="button" className="ka-btn ka-btn-secondary" role="tab" aria-selected={mode === id} onClick={() => { setMode(id); setError(""); }}>{label}</button>
  );
  return (
    <div className="ka-card">
      <Mark width={32} label />
      <h1 className="ka-card-title">{mode === "up" ? "Sign up" : "Sign in"}</h1>
      <p className="ka-card-text">Projects, keys, usage and plans for what KingsAuth hosts.</p>
      {kc ? <Button primary block id="kingschat" onClick={() => { location.href = "/api/auth/sign-in/kingschat?callbackURL=/dashboard"; }}>Continue with KingsChat</Button> : null}
      {kc ? <div className="ka-divider"><span className="ka-label">or</span></div> : null}
      <div className="tabs" role="tablist" aria-label="Sign in or sign up">{tab("in", "Sign in")}{tab("up", "Sign up")}</div>
      <ErrorBox id="auth-error" message={error} />
      <form key={mode} onSubmit={submit}>
        {mode === "up" ? <Field label="Your name">{(p) => <Input {...p} type="text" name="name" autoComplete="name" required />}</Field> : null}
        <Field label="Email">{(p) => <Input {...p} type="email" name="email" autoComplete="email" placeholder="user@email.com" required />}</Field>
        <Field label="Password" hint={mode === "up" ? "At least 8 characters." : undefined}>
          {(p) => <Input {...p} type="password" name="password" autoComplete={mode === "up" ? "new-password" : "current-password"} required minLength={8} />}
        </Field>
        <Button type="submit" primary={!kc} block disabled={busy}>{mode === "up" ? "Create account" : "Sign in"}</Button>
      </form>
      {pk ? <Button block onClick={passkeySignIn}>Sign in with a passkey</Button> : null}
      <span className="ka-hint">After you sign up we email a link to confirm your address. You can use the dashboard before you do; joining a team by invitation needs it.</span>
    </div>
  );
}
