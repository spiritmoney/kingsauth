"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type FormEvent } from "react";
import { api, fmtDate, fmtNum } from "../api.ts";
import { Badge, Callout, Dialog, EmptyState, Skeleton, Stat, Table, useToast } from "../ds/index.tsx";
import { SignIn } from "../SignIn.tsx";
import { useDashboard, useTitle } from "../Shell.tsx";
import { Button, ButtonLink, ErrorBox, Field, Input, Select } from "../ui.tsx";
import { Checklist } from "./Checklist.tsx";
import { UsageChart } from "./UsageChart.tsx";

type Can = { write: boolean; billing: boolean; delete: boolean; invite: boolean; manageMembers: boolean };
interface Data {
  project: any; entitlement: any; keys: any[]; can: Can;
  series: { daily: { date: string; count: number }[] | null; monthly: { month: string; count: number }[] };
  activity: { at: number; text: string }[];
}
interface PCtx { id: string; data: Data; refresh: () => void }
const P = createContext<PCtx>(null as never);
const useProject = () => useContext(P);

export function ProjectPage({ id, tab }: { id: string; tab: string }) {
  const { me } = useDashboard();
  return me ? <Project id={id} tab={tab} /> : <SignIn />;
}

function Loading() {
  return (
    <div className="stack" aria-busy="true" role="status">
      <span className="sr">Loading the project…</span>
      <Skeleton width="40%" height={32} />
      <div className="stats"><Skeleton height={96} /><Skeleton height={96} /><Skeleton height={96} /><Skeleton height={96} /></div>
      <Skeleton height={200} />
    </div>
  );
}

function Project({ id, tab }: { id: string; tab: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState("");
  const [version, setVersion] = useState(0);
  const { reloadProjects } = useDashboard();
  const refresh = useCallback(() => { setVersion((v) => v + 1); reloadProjects(); }, [reloadProjects]);
  useTitle(data?.project.name ?? "");

  useEffect(() => {
    api("GET", "/dashboard/api/projects/" + id).then(
      (d) => { setData(d); setMissing(false); },
      (e) => (e.status === 404 ? setMissing(true) : setFailure(e.message)),
    );
  }, [id, version]);

  if (missing) {
    return (
      <EmptyState title="Project not found" text="It may have been deleted, or you may not be on its team." action={<ButtonLink href="/dashboard">Back to projects</ButtonLink>} />
    );
  }
  if (failure) return <EmptyState title="Something went wrong" text={failure} action={<Button onClick={() => { setFailure(""); refresh(); }}>Try again</Button>} />;
  if (!data) return <Loading />;

  const p = data.project;
  return (
    <P.Provider value={{ id, data, refresh }}>
      <div className="stack">
        <div className="row">
          <h1>{p.name}</h1>
          <span className="row-tags"><Badge kind={p.plan === "pro" ? "solid" : "neutral"}>{p.plan === "pro" ? "Pro" : "Free"}</Badge><Badge kind="quiet">{"Your role: " + p.role}</Badge></span>
        </div>
        <RevealDialog />
        {tab === "" ? <Overview /> : null}
        {tab === "keys" ? <Keys /> : null}
        {tab === "usage" ? <UsagePage /> : null}
        {tab === "plan" ? <Plan /> : null}
        {tab === "team" ? <Team /> : null}
        {tab === "settings" ? <Settings /> : null}
      </div>
    </P.Provider>
  );
}

// ---------------------------------------------------------------- the key, shown once

function RevealDialog() {
  const { say, reveal, setReveal } = useDashboard();
  const { id } = useProject();
  const [copied, setCopied] = useState(false);
  if (!reveal || reveal.projectId !== id) return null;
  const r = reveal;
  const close = () => { setReveal(null); setCopied(false); };
  return (
    <Dialog open onClose={close} title="Copy your key now" labelledBy="reveal-h"
      footer={<>
        <Button primary id="copy-key" onClick={async () => { await navigator.clipboard?.writeText(r.key).catch(() => {}); setCopied(true); say("Key copied."); }}>{copied ? "Copied" : "Copy key"}</Button>
        <Button onClick={close}>I have saved it</Button>
      </>}>
      <Callout kind="warning" title="Shown once">This is the only time the whole key is shown. Put it in your server&apos;s environment as <code>KINGSAUTH_PROJECT_KEY</code>. Never put it in front-end code.</Callout>
      <code className="secret" id="revealed-key">{r.key}</code>
    </Dialog>
  );
}

// ---------------------------------------------------------------- overview

const seriesOf = (d: Data) =>
  d.series.daily
    ? { points: d.series.daily.map((x) => ({ label: fmtDay(x.date), count: x.count })), unit: "transactions", title: "Last 30 days" }
    : { points: d.series.monthly.map((x) => ({ label: x.month, count: x.count })), unit: "transactions", title: "Last 6 months" };
const fmtDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function Overview() {
  const { id, data } = useProject();
  const p = data.project;
  const u = p.usage;
  const ent = data.entitlement;
  const status = p.disabled ? "Switched off" : ent?.blocked ? "Sends blocked" : "On";
  const s = seriesOf(data);
  const total = s.points.reduce((a, b) => a + b.count, 0);
  const relative = (at: number) => fmtDate(at);
  return (
    <>
      <div className="stats">
        <Stat label="Transactions this month" id="stat-usage" value={`${fmtNum(u.count)} of ${fmtNum(u.included)}`} hint={u.month} />
        <Stat label="Active keys" id="stat-keys" value={String(data.keys.length)} hint={<Link href={`/dashboard/projects/${id}/keys`}>Manage keys</Link>} />
        <Stat label="Plan" id="stat-plan" value={p.plan === "pro" ? "Pro" : "Free"} hint={<Link href={`/dashboard/projects/${id}/plan`}>See the plan</Link>} />
        <Stat label="Status" id="stat-status" value={status} hint={ent?.blocked ? "Free transactions used" : p.disabled ? "Switched off in Settings" : "Wallet sends are allowed"} />
      </div>
      <Checklist projectId={id} hasKey={data.keys.length > 0} used={u.count} />
      <section aria-labelledby="chart-h" className="panel">
        <div className="row"><h2 id="chart-h">{s.title}</h2><span className="muted small">{fmtNum(total)} wallet transactions</span></div>
        {total === 0 ? <EmptyState title="Nothing counted yet" text="Your first wallet transaction will show up here." action={<ButtonLink href="/docs/wallets">Give users wallets</ButtonLink>} /> : (
          <UsageChart points={s.points} unit={s.unit} summary={`${s.title}: ${fmtNum(total)} wallet transactions, most in one ${data.series.daily ? "day" : "month"}: ${fmtNum(Math.max(...s.points.map((x) => x.count)))}.`} />
        )}
      </section>
      <section aria-labelledby="activity-h" className="panel">
        <h2 id="activity-h">Recent activity</h2>
        {data.activity.length ? (
          <ul className="activity">
            {data.activity.map((a, i) => <li key={i}><span>{a.text}</span><span className="muted small">{relative(a.at)}</span></li>)}
          </ul>
        ) : <EmptyState title="No activity yet" text="Changes to the project show up here." />}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- keys

function Keys() {
  const { id, data, refresh } = useProject();
  const { say, setReveal } = useDashboard();
  const toast = useToast();
  const can = data.can;
  const [open, setOpen] = useState(false);
  const [revoking, setRevoking] = useState<any | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setBusy(true);
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    try {
      const r = await api("POST", `/dashboard/api/projects/${id}/keys`, { name });
      setOpen(false);
      setReveal({ projectId: id, key: r.apiKey, name: name || "Key" });
      toast("Key created.", "success");
      refresh();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function revoke() {
    if (!revoking) return;
    try {
      await api("DELETE", `/dashboard/api/projects/${id}/keys/${revoking.id}`);
      say("Key revoked.");
      toast("Key revoked.", "success");
      setRevoking(null);
      refresh();
    } catch (err) { toast((err as Error).message, "danger"); }
  }
  return (
    <section className="panel" aria-labelledby="keys-h">
      <div className="row">
        <div><h2 id="keys-h">API keys</h2><p className="muted">A key lets your server report usage and ask for its plan. The whole key is shown once, when it is made.</p></div>
        <Button primary id="create-key" disabled={!can.write} onClick={() => { setError(""); setOpen(true); }}>Create a key</Button>
      </div>
      <Table
        label="API keys"
        columns={[{ key: "name", label: "Name" }, { key: "prefix", label: "Starts with" }, { key: "made", label: "Created", hideSmall: true }, { key: "act", label: "Actions" }]}
        empty={<EmptyState title="No keys" text="Make a key to connect your server." />}
        rows={data.keys.map((k) => ({
          name: k.name,
          prefix: <code>{k.prefix}</code>,
          made: fmtDate(k.createdAt),
          act: <Button disabled={!can.write} aria-label={`Revoke the key ${k.name}`} onClick={() => setRevoking(k)}>Revoke</Button>,
        }))}
      />
      <Dialog open={open} onClose={() => setOpen(false)} title="Create a key"
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button primary type="submit" form="key-form" disabled={busy}>Create a key</Button></>}>
        <form id="key-form" onSubmit={create}>
          <Field label="Name for the new key" hint="For example: production server.">{(p) => <Input {...p} type="text" name="name" maxLength={60} autoComplete="off" autoFocus />}</Field>
          <ErrorBox id="key-error" message={error} />
        </form>
      </Dialog>
      <Dialog open={!!revoking} onClose={() => setRevoking(null)} title="Revoke this key?"
        footer={<><Button onClick={() => setRevoking(null)}>Cancel</Button><Button className="ka-btn ka-btn-danger" id="confirm-revoke" onClick={revoke}>Revoke key</Button></>}>
        <p>{`"${revoking?.name ?? ""}" stops working at once. Servers that use it can no longer report usage.`}</p>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------- usage

function UsagePage() {
  const { data } = useProject();
  const p = data.project;
  const u = p.usage;
  const included = u.included;
  const s = data.series.monthly;
  return (
    <>
      <section className="panel" aria-labelledby="usage-h">
        <h2 id="usage-h">Usage this month</h2>
        <p><strong id="usage-text">{`${fmtNum(u.count)} of ${fmtNum(included)}`}</strong>{` wallet transactions in ${u.month}`}</p>
        <progress max={included} value={Math.min(u.count, included)} aria-label={`${u.count} of ${included} transactions used`} />
        {p.plan === "pro"
          ? <p className="muted small">{`Pro includes ${fmtNum(included)} a month; more are US$0.005 each.${u.overageCents ? ` Extra so far: US$${(u.overageCents / 100).toFixed(2)}.` : ""}`}</p>
          : <p className="muted small">Free includes 1,000 a month. Past that, new sends wait for next month or an upgrade.</p>}
      </section>
      <section className="panel" aria-labelledby="months-h">
        <h2 id="months-h">Month by month</h2>
        <UsageChart points={s.map((m) => ({ label: m.month, count: m.count }))} unit="transactions" summary={`Wallet transactions for the last ${s.length} months. This month: ${fmtNum(u.count)}.`} />
        <Table
          label="Usage by month"
          columns={[{ key: "m", label: "Month" }, { key: "c", label: "Transactions", num: true }, { key: "of", label: "Of 1,000 free", num: true, hideSmall: true }]}
          rows={[...s].reverse().map((m) => ({ m: m.month, c: fmtNum(m.count), of: `${Math.round((m.count / 1000) * 100)}%` }))}
        />
      </section>
    </>
  );
}

// ---------------------------------------------------------------- plan

function Plan() {
  const { id, data } = useProject();
  const p = data.project;
  const ent = data.entitlement;
  const can = data.can;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [payment, setPayment] = useState<any | null>(null);
  const pro = p.plan === "pro";
  return (
    <>
      <Callout kind="warning" title="Payments not live" id="payments-not-live">Pro costs US$29 a month for each project. The checkout is a stand-in until a payment provider is connected, so nothing can be paid yet.</Callout>
      <div className="plans">
        <section className="plan" aria-labelledby="free-h">
          <div className="row"><h2 id="free-h">Free</h2>{!pro ? <Badge kind="solid">Current plan</Badge> : null}</div>
          <p className="price">$0</p>
          <ul><li>1,000 wallet transactions a month</li><li>Projects, keys and usage</li></ul>
        </section>
        <section className="plan" aria-labelledby="pro-h">
          <div className="row"><h2 id="pro-h">Pro</h2>{pro ? <Badge kind="solid" id="plan-badge">Current plan</Badge> : null}</div>
          <p className="price">$29 <span>a month for each project</span></p>
          <ul><li>1,000 transactions included, then $0.005 each</li><li>Network fees paid for your users</li><li>Session keys and fees in tokens</li></ul>
          <ErrorBox id="plan-error" message={error} />
          <Button primary disabled={!can.billing || pro || busy} onClick={async () => {
            setError(""); setBusy(true);
            try { setPayment((await api("POST", `/dashboard/api/projects/${id}/upgrade`, { provider: "usd" })).payment); }
            catch (err) { setError((err as Error).message); } finally { setBusy(false); }
          }}>Upgrade to Pro</Button>
        </section>
      </div>
      {payment ? (
        <Callout kind="note" title="Checkout made" id="payment-note">{`A checkout was made for US$${(payment.usdCents / 100).toFixed(2)} (reference ${payment.id}). Payments are not live yet, so nothing can be paid and your plan has not changed.`}</Callout>
      ) : null}
      <section className="panel" aria-labelledby="ent-h">
        <h2 id="ent-h">Plan status</h2>
        {p.paidUntil ? <p>{`Paid until ${fmtDate(p.paidUntil)}${p.cancelAtEnd ? ", then back to Free" : ""}.`}</p> : null}
        {ent ? (
          <p id="entitlement">
            Entitlement: <Badge kind={ent.blocked || ent.reason === "disabled" ? "danger" : "success"}>{ent.blocked ? "sends blocked (free quota used)" : ent.reason === "disabled" ? "switched off" : "current"}</Badge>
            {` signed for ${ent.plan === "pro" ? "Pro features" : "the Free plan"}, renews by ${fmtDate(ent.expiresAt)}.`}
          </p>
        ) : <p className="muted">The entitlement could not be read just now.</p>}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- team

function Team() {
  const { id, data } = useProject();
  const { say } = useDashboard();
  const toast = useToast();
  const router = useRouter();
  const can = data.can;
  const [t, setT] = useState<any | null>(null);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<any | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api("GET", `/dashboard/api/projects/${id}/team`).then(setT, (e) => setError(e.message)); }, [id, version]);
  if (!t) return error ? <ErrorBox id="team-error" message={error} /> : <div className="stack" aria-busy="true"><Skeleton height={44} /><Skeleton height={44} /></div>;

  const roleOptions = (current: string) => (t.roles as string[]).filter((r) => r !== "owner" || current === "owner").map((r) => <option key={r} value={r}>{r}</option>);
  const act = async (path: string, body: unknown, msg: string) => {
    try { await api("POST", `/dashboard/api/projects/${id}/team/${path}`, body); say(msg); toast(msg, "success"); setVersion((v) => v + 1); return true; } catch (e) { setError((e as Error).message); toast((e as Error).message, "danger"); return false; }
  };
  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const fd = new FormData(e.currentTarget);
    if (await act("invite", { email: String(fd.get("email")).trim(), role: String(fd.get("role")) }, "Invitation sent.")) setOpen(false);
  }
  return (
    <section className="panel" aria-labelledby="team-h">
      <div className="row">
        <div><h2 id="team-h">Team</h2><p className="muted">Owners do everything. Admins manage the team and billing. Developers manage keys, the name and the switch. Viewers only look.</p></div>
        <Button primary id="invite" disabled={!can.invite} onClick={() => { setError(""); setOpen(true); }}>Invite someone</Button>
      </div>
      <Table
        label="Team members"
        columns={[{ key: "p", label: "Person" }, { key: "r", label: "Role" }, { key: "a", label: "Actions" }]}
        rows={t.members.map((m: any) => ({
          p: <span>{(m.user?.name || m.user?.email || "Someone") + (m.isYou ? " (you)" : "")}{m.user?.email ? <span className="muted small block">{m.user.email}</span> : null}</span>,
          r: can.manageMembers && !m.isYou
            ? <Select name="role" aria-label={`Role of ${m.user?.name || "this person"}`} value={m.role} onChange={(e) => act("role", { memberId: m.id, role: e.target.value }, "Role changed.")}>{roleOptions(m.role)}</Select>
            : <Badge kind={m.role === "owner" ? "solid" : "neutral"}>{m.role}</Badge>,
          a: can.manageMembers || m.isYou ? <Button onClick={() => setRemoving(m)}>{m.isYou ? "Leave" : "Remove"}</Button> : null,
        }))}
      />
      {t.invitations.length ? (
        <>
          <h3>Waiting for an answer</h3>
          <Table
            label="Invitations"
            columns={[{ key: "e", label: "Email" }, { key: "r", label: "Role" }, { key: "a", label: "Actions" }]}
            rows={t.invitations.map((i: any) => ({ e: i.email, r: <Badge kind="quiet">{i.role}</Badge>, a: <Button onClick={() => act("revoke", { invitationId: i.id }, "Invitation withdrawn.")}>Withdraw</Button> }))}
          />
        </>
      ) : null}
      <Dialog open={open} onClose={() => setOpen(false)} title="Invite someone"
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button primary type="submit" form="invite-form">Send invitation</Button></>}>
        <form id="invite-form" onSubmit={invite}>
          <Field label="Email to invite">{(p) => <Input {...p} type="email" name="email" required autoComplete="off" autoFocus />}</Field>
          <Field label="Role">{(p) => <Select {...p} name="role" defaultValue="viewer">{roleOptions("viewer")}</Select>}</Field>
          <ErrorBox id="team-error" message={error} />
        </form>
      </Dialog>
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={removing?.isYou ? "Leave this project?" : "Remove this person?"}
        footer={<><Button onClick={() => setRemoving(null)}>Cancel</Button><Button className="ka-btn ka-btn-danger" id="confirm-remove" onClick={async () => {
          const m = removing;
          setRemoving(null);
          if ((await act("remove", { memberId: m.id }, "Removed.")) && m.isYou) router.replace("/dashboard");
        }}>{removing?.isYou ? "Leave" : "Remove"}</Button></>}>
        <p>{removing?.isYou ? "You will lose access to this project." : `${removing?.user?.name || "This person"} will lose access to this project.`}</p>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------- settings

function Settings() {
  const { id, data, refresh } = useProject();
  const { say, reloadProjects } = useDashboard();
  const toast = useToast();
  const router = useRouter();
  const p = data.project;
  const can = data.can;
  const [error, setError] = useState("");
  const [name, setName] = useState(p.name);
  const [killOpen, setKillOpen] = useState(false);
  useEffect(() => setName(p.name), [p.name]);
  const off = p.disabled;
  const operator = off && p.disabledBy === "operator";

  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    try { await api("PATCH", `/dashboard/api/projects/${id}`, { name: name.trim() }); say("Renamed."); toast("Project renamed.", "success"); refresh(); } catch (err) { setError((err as Error).message); }
  }
  async function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (String(new FormData(e.currentTarget).get("confirm")).trim() !== p.name) { setError("That is not the project's name."); return; }
    try { await api("DELETE", `/dashboard/api/projects/${id}`); say("Project deleted."); toast("Project deleted.", "success"); reloadProjects(); router.replace("/dashboard"); } catch (err) { setError((err as Error).message); }
  }
  async function toggle() {
    try { await api("POST", `/dashboard/api/projects/${id}/kill`, { on: !off }); say(off ? "Project switched on." : "Project switched off."); toast(off ? "Project switched on." : "Project switched off.", "success"); setKillOpen(false); refresh(); }
    catch (err) { toast((err as Error).message, "danger"); }
  }
  return (
    <>
      <section className="panel" aria-labelledby="settings-h">
        <h2 id="settings-h">Rename the project</h2>
        <form className="inline" onSubmit={rename}>
          <Field label="Project name">{(f) => <Input {...f} type="text" name="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" />}</Field>
          <Button type="submit" disabled={!can.write}>Rename</Button>
        </form>
        <ErrorBox id="settings-error" message={error} />
      </section>
      <section className="panel danger-zone" data-status="danger" aria-labelledby="kill-h">
        <h2 id="kill-h">Danger zone</h2>
        <div className="danger-row">
          <div>
            <strong>Kill switch</strong>
            <p className="muted">{off ? <Badge kind="danger" id="kill-state">{operator ? "Switched off by the service operator" : "Switched off"}</Badge> : <Badge kind="success" id="kill-state">On</Badge>}</p>
            <p className="muted small">Switching a project off turns its Pro features off at once. Plain sends and your users&apos; wallets are never held hostage: nothing is frozen.</p>
            {operator ? <p className="muted small">The operator switched this project off. Only they can switch it back on.</p> : null}
          </div>
          <Button className={off ? "ka-btn" : "ka-btn ka-btn-danger"} id="kill-button" disabled={!can.write || operator} onClick={() => (off ? toggle() : setKillOpen(true))}>{off ? "Switch on" : "Switch off"}</Button>
        </div>
        <hr />
        {can.delete ? (
          <form onSubmit={remove}>
            <strong>Delete this project</strong>
            <p className="muted small">This removes its keys and usage counts. It cannot be undone.</p>
            <div className="inline">
              <Field label="Type the project's name to delete it">{(f) => <Input {...f} type="text" name="confirm" autoComplete="off" />}</Field>
              <Button className="ka-btn ka-btn-danger" type="submit">Delete project</Button>
            </div>
          </form>
        ) : <p className="muted">Only an owner can delete a project.</p>}
      </section>
      <Dialog open={killOpen} onClose={() => setKillOpen(false)} title="Switch this project off?"
        footer={<><Button onClick={() => setKillOpen(false)}>Cancel</Button><Button className="ka-btn ka-btn-danger" id="confirm-kill" onClick={toggle}>Switch off</Button></>}>
        <p>Pro features for this project stop at once. You can switch it back on whenever you like.</p>
      </Dialog>
    </>
  );
}
