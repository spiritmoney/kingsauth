"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { useDashboard, useTitle } from "./Shell.tsx";
import { Button, ButtonLink, ErrorBox } from "./ui.tsx";

export function InvitationPage() {
  useTitle("Invitation");
  const router = useRouter();
  const { me, say, config } = useDashboard();
  const [info, setInfo] = useState<any | null | undefined>(undefined);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(location.search).get("token") ?? "";
    setToken(t);
    if (config.demo) { setInfo(null); return; }
    api("GET", "/api/auth/org/invitation?token=" + encodeURIComponent(t)).then((r) => setInfo(r.invitation), () => setInfo(null));
  }, [config.demo]);

  if (info === undefined) return <div className="auth"><p className="loading" role="status">Checking your invitation…</p></div>;
  if (!info) {
    return (
      <div className="auth">
        <div className="card">
          <h1>This invitation cannot be used</h1>
          <p>It has expired, was withdrawn, or was already used. Ask for a new one.</p>
          <ButtonLink href="/dashboard">Go to the dashboard</ButtonLink>
        </div>
      </div>
    );
  }
  async function accept() {
    setError(""); setBusy(true);
    try {
      await api("POST", "/api/auth/org/invitation/accept", { token });
      say("You joined the project.");
      router.replace("/dashboard");
    } catch (x: any) {
      setError(x.code === "email_not_verified" ? "Confirm your email first: open the link we sent when you signed up, then come back to this page."
        : x.code === "invitation_email_mismatch" ? `Sign in with ${info.email} to accept this invitation.` : x.message);
    } finally { setBusy(false); }
  }
  return (
    <div className="auth">
      <div className="card">
        <h1>{"Join " + info.organization.name}</h1>
        <p>{`You were invited as ${info.role} on this project, with the email ${info.email}.`}</p>
        {me ? (
          <div>
            <ErrorBox id="inv-error" message={error} />
            <Button primary disabled={busy} onClick={accept}>Accept the invitation</Button>
          </div>
        ) : (
          <div>
            <p>Sign in or sign up with that email first, then open this link again.</p>
            <ButtonLink primary href="/dashboard">Sign in or sign up</ButtonLink>
          </div>
        )}
      </div>
    </div>
  );
}
