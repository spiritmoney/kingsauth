"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, fmtDate, fmtNum } from "./api.ts";
import { SignIn } from "./SignIn.tsx";
import { useDashboard, useTitle } from "./Shell.tsx";
import { Button, ButtonLink, ErrorBox, Field, Input, Select } from "./ui.tsx";

export function ProjectPage({ id }: { id: string }) {
  const { me } = useDashboard();
  return me ? <Project id={id} /> : <SignIn />;
}

type Can = { write: boolean; billing: boolean; delete: boolean; invite: boolean; manageMembers: boolean };

function Project({ id }: { id: string }) {
  const { reveal } = useDashboard();
  const [data, setData] = useState<any | null>(null);
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState("");
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useTitle(data?.project.name ?? "");

  useEffect(() => {
    api("GET", "/dashboard/api/projects/" + id).then(
      (d) => { setData(d); setMissing(false); },
      (e) => (e.status === 404 ? setMissing(true) : setFailure(e.message)),
    );
  }, [id, version]);

  if (missing) {
    return (
      <div className="card">
        <h1>Project not found</h1>
        <p>It may have been deleted, or you may not be on its team.</p>
        <ButtonLink href="/dashboard">Back to projects</ButtonLink>
      </div>
    );
  }
  if (failure) return <div className="card"><h1>Something went wrong</h1><p role="alert">{failure}</p><Button onClick={() => { setFailure(""); refresh(); }}>Try again</Button></div>;
  if (!data) return <p className="loading" role="status">Loading the project…</p>;

  const { project: p, entitlement: ent, keys, can } = data as { project: any; entitlement: any; keys: any[]; can: Can };
  return (
    <div className="stack">
      <p><Link href="/dashboard">All projects</Link></p>
      <div className="row"><h1>{p.name}</h1><span className="tag quiet">{"Your role: " + p.role}</span></div>
      {reveal?.projectId === id ? <Reveal /> : null}
      <Usage p={p} />
      <PlanSection id={id} p={p} ent={ent} can={can} />
      <KeysSection id={id} keys={keys} can={can} refresh={refresh} />
      <KillSection id={id} p={p} can={can} refresh={refresh} />
      <TeamSection key={version} id={id} can={can} />
      <SettingsSection id={id} p={p} can={can} refresh={refresh} />
    </div>
  );

}

function Reveal() {
  const { say, reveal, setReveal } = useDashboard();
  const [copied, setCopied] = useState(false);
  if (!reveal) return null;
  const r = reveal;
  return (
    <section className="card" aria-labelledby="reveal-h">
      <h2 id="reveal-h">Copy your key now</h2>
      <p className="notice warn">This is the only time the whole key is shown. Put it in your server&apos;s environment as KINGSAUTH_PROJECT_KEY. Never put it in front-end code.</p>
      <code className="secret" id="revealed-key">{r.key}</code>
      <div className="inline">
        <Button primary onClick={async () => { await navigator.clipboard?.writeText(r.key).catch(() => {}); setCopied(true); say("Key copied."); }}>{copied ? "Copied" : "Copy key"}</Button>
        <Button onClick={() => setReveal(null)}>I have saved it</Button>
      </div>
    </section>
  );
}

function Usage({ p }: { p: any }) {
  const u = p.usage;
  return (
    <section className="card" aria-labelledby="usage-h">
      <h2 id="usage-h">Usage this month</h2>
      <p><strong id="usage-text">{`${fmtNum(u.count)} of ${fmtNum(u.included)}`}</strong>{` wallet transactions in ${u.month}`}</p>
      <progress max={u.included} value={Math.min(u.count, u.included)} aria-label={`${u.count} of ${u.included} transactions used`} />
      {p.plan === "pro"
        ? <p className="muted small">{`Pro includes ${fmtNum(u.included)} a month; more are US$0.005 each.${u.overageCents ? ` Extra so far: US$${(u.overageCents / 100).toFixed(2)}.` : ""}`}</p>
        : <p className="muted small">Free includes 1,000 a month. Past that, new sends wait for next month or an upgrade.</p>}
    </section>
  );
}

function PlanSection({ id, p, ent, can }: { id: string; p: any; ent: any; can: Can }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [payment, setPayment] = useState<any | null>(null);
  return (
    <section className="card" aria-labelledby="plan-h">
      <h2 id="plan-h">Plan</h2>
      <p>
        <span className={"tag" + (p.plan === "pro" ? " solid" : "")} id="plan-badge">{p.plan === "pro" ? "Pro" : "Free"}</span>
        {p.paidUntil ? ` paid until ${fmtDate(p.paidUntil)}${p.cancelAtEnd ? ", then back to Free" : ""}` : ""}
      </p>
      {ent ? (
        <p id="entitlement">
          Entitlement: <span className={"tag" + (ent.blocked || ent.reason === "disabled" ? " solid" : "")}>{ent.blocked ? "sends blocked (free quota used)" : ent.reason === "disabled" ? "switched off" : "current"}</span>
          {` · signed for ${ent.plan === "pro" ? "Pro features" : "the Free plan"}, renews by ${fmtDate(ent.expiresAt)}`}
        </p>
      ) : <p className="muted">The entitlement could not be read just now.</p>}
      <p className="notice warn" id="payments-not-live"><strong>Payments not live. </strong>Pro costs US$29 a month for each project. The checkout below is a stand-in until a payment provider is connected.</p>
      <ErrorBox id="plan-error" message={error} />
      <Button primary disabled={!can.billing || p.plan === "pro" || busy} onClick={async () => {
        setError(""); setBusy(true);
        try { setPayment((await api("POST", `/dashboard/api/projects/${id}/upgrade`, { provider: "usd" })).payment); }
        catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>Upgrade to Pro</Button>
      {payment ? (
        <div className="notice" id="payment-note" role="status">
          <p>{`A checkout was made for US$${(payment.usdCents / 100).toFixed(2)} (reference ${payment.id}). Payments are not live yet, so nothing can be paid and your plan has not changed.`}</p>
          <p className="muted small">When the owner connects a payment provider, this button opens its checkout.</p>
        </div>
      ) : null}
    </section>
  );
}

function KeysSection({ id, keys, can, refresh }: { id: string; keys: any[]; can: Can; refresh: () => void }) {
  const { say, setReveal } = useDashboard();
  const [error, setError] = useState("");
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name")).trim();
    try {
      const r = await api("POST", `/dashboard/api/projects/${id}/keys`, { name });
      setReveal({ projectId: id, key: r.apiKey, name: name || "Key" });
      form.reset();
      refresh();
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <section className="card" aria-labelledby="keys-h">
      <h2 id="keys-h">API keys</h2>
      <p className="muted">A key lets your server report usage and ask for its plan. The whole key is shown once, when it is made.</p>
      <ErrorBox id="key-error" message={error} />
      {keys.length ? (
        <div className="scroll">
          <table className="table">
            <caption className="sr">API keys</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Starts with</th><th scope="col" className="hide-small">Made</th><th scope="col"><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td><code>{k.prefix}</code></td>
                  <td className="hide-small">{fmtDate(k.createdAt)}</td>
                  <td>
                    <Button disabled={!can.write} aria-label={`Revoke the key ${k.name}`} onClick={async () => {
                      if (!confirm(`Revoke "${k.name}"? Servers using it stop working at once.`)) return;
                      try { await api("DELETE", `/dashboard/api/projects/${id}/keys/${k.id}`); say("Key revoked."); refresh(); } catch (err) { setError((err as Error).message); }
                    }}>Revoke</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No keys. Make one to connect your server.</p>}
      <form className="inline" onSubmit={create}>
        <Field label="Name for the new key">{(p) => <Input {...p} type="text" name="name" maxLength={60} placeholder="For example: production server" autoComplete="off" />}</Field>
        <Button type="submit" primary disabled={!can.write}>Create a key</Button>
      </form>
    </section>
  );
}

function KillSection({ id, p, can, refresh }: { id: string; p: any; can: Can; refresh: () => void }) {
  const { say } = useDashboard();
  const [error, setError] = useState("");
  const off = p.disabled;
  const operator = off && p.disabledBy === "operator";
  return (
    <section className="card" aria-labelledby="kill-h">
      <h2 id="kill-h">Kill switch</h2>
      <p>{off
        ? <span className="tag solid" id="kill-state">{operator ? "Switched off by the service operator" : "Switched off"}</span>
        : <span className="tag" id="kill-state">On</span>}</p>
      <p className="muted">Switching a project off turns its Pro features off at once. Plain sends and your users&apos; wallets are never held hostage: nothing is frozen.</p>
      {operator ? <p className="notice warn">The operator switched this project off. Only they can switch it back on.</p> : null}
      <ErrorBox id="kill-error" message={error} />
      <Button primary={off} disabled={!can.write || operator} onClick={async () => {
        try { await api("POST", `/dashboard/api/projects/${id}/kill`, { on: !off }); say(off ? "Project switched on." : "Project switched off."); refresh(); } catch (err) { setError((err as Error).message); }
      }}>{off ? "Switch on" : "Switch off"}</Button>
    </section>
  );
}

function TeamSection({ id, can }: { id: string; can: Can }) {
  const { say } = useDashboard();
  const router = useRouter();
  const [t, setT] = useState<any | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => { api("GET", `/dashboard/api/projects/${id}/team`).then(setT, (e) => setError(e.message)); }, [id, version]);
  if (!t) return <section className="card" aria-labelledby="team-h"><h2 id="team-h">Team</h2><ErrorBox id="team-error" message={error} />{error ? null : <p className="loading" role="status">Loading the team…</p>}</section>;

  const roleOptions = (current: string) => (t.roles as string[]).filter((r) => r !== "owner" || current === "owner").map((r) => <option key={r} value={r}>{r}</option>);
  const act = async (path: string, body: unknown, msg: string) => {
    try { await api("POST", `/dashboard/api/projects/${id}/team/${path}`, body); say(msg); setVersion((v) => v + 1); return true; } catch (e) { setError((e as Error).message); return false; }
  };
  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (await act("invite", { email: String(fd.get("email")).trim(), role: String(fd.get("role")) }, "Invitation sent.")) form.reset();
  }
  return (
    <section className="card" aria-labelledby="team-h">
      <h2 id="team-h">Team</h2>
      <p className="muted">Owners do everything. Admins manage the team and billing. Developers manage keys, the name and the switch. Viewers only look.</p>
      <ErrorBox id="team-error" message={error} />
      <div className="scroll">
        <table className="table">
          <caption className="sr">Team members</caption>
          <thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col"><span className="sr">Actions</span></th></tr></thead>
          <tbody>
            {t.members.map((m: any) => (
              <tr key={m.id}>
                <td>{(m.user?.name || m.user?.email || "Someone") + (m.isYou ? " (you)" : "")}{m.user?.email ? <div className="muted small">{m.user.email}</div> : null}</td>
                <td>
                  {can.manageMembers && !m.isYou
                    ? <Select name="role" aria-label={`Role of ${m.user?.name || "this person"}`} value={m.role} onChange={(e) => act("role", { memberId: m.id, role: e.target.value }, "Role changed.")}>{roleOptions(m.role)}</Select>
                    : m.role}
                </td>
                <td>
                  {can.manageMembers || m.isYou ? (
                    <Button onClick={async () => {
                      if (!confirm(m.isYou ? "Leave this project?" : "Remove this person?")) return;
                      if ((await act("remove", { memberId: m.id }, "Removed.")) && m.isYou) router.replace("/dashboard");
                    }}>{m.isYou ? "Leave" : "Remove"}</Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.invitations.length ? (
        <div>
          <h3>Waiting for an answer</h3>
          <ul>{t.invitations.map((i: any) => (
            <li key={i.id}>{`${i.email} as ${i.role} `}<Button onClick={() => act("revoke", { invitationId: i.id }, "Invitation withdrawn.")}>Withdraw</Button></li>
          ))}</ul>
        </div>
      ) : null}
      <h3>Invite someone</h3>
      <form className="inline" onSubmit={invite}>
        <Field label="Email to invite">{(p) => <Input {...p} type="email" name="email" required autoComplete="off" />}</Field>
        <Field label="Role">{(p) => <Select {...p} name="role" defaultValue="viewer">{roleOptions("viewer")}</Select>}</Field>
        <Button type="submit" primary disabled={!can.invite}>Send invitation</Button>
      </form>
    </section>
  );
}

function SettingsSection({ id, p, can, refresh }: { id: string; p: any; can: Can; refresh: () => void }) {
  const { say } = useDashboard();
  const router = useRouter();
  const [error, setError] = useState("");
  const [name, setName] = useState(p.name);
  useEffect(() => setName(p.name), [p.name]);
  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    try { await api("PATCH", `/dashboard/api/projects/${id}`, { name: name.trim() }); say("Renamed."); refresh(); } catch (err) { setError((err as Error).message); }
  }
  async function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (String(new FormData(e.currentTarget).get("confirm")).trim() !== p.name) { setError("That is not the project's name."); return; }
    try { await api("DELETE", `/dashboard/api/projects/${id}`); say("Project deleted."); router.replace("/dashboard"); } catch (err) { setError((err as Error).message); }
  }
  return (
    <section className="card" aria-labelledby="settings-h">
      <h2 id="settings-h">Settings</h2>
      <ErrorBox id="settings-error" message={error} />
      <form className="inline" onSubmit={rename}>
        <Field label="Project name">{(f) => <Input {...f} type="text" name="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" />}</Field>
        <Button type="submit" disabled={!can.write}>Rename</Button>
      </form>
      <hr />
      {can.delete ? (
        <form className="inline" onSubmit={remove}>
          <Field label="Type the project's name to delete it" hint="This removes its keys and usage counts. It cannot be undone.">{(f) => <Input {...f} type="text" name="confirm" autoComplete="off" />}</Field>
          <Button type="submit">Delete project</Button>
        </form>
      ) : <p className="muted">Only an owner can delete a project.</p>}
    </section>
  );
}
