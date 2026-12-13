"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api, fmtNum } from "../api.ts";
import { Badge, Dialog, EmptyState, Skeleton, Table, useToast } from "../ds/index.tsx";
import { SignIn } from "../SignIn.tsx";
import { useDashboard, useTitle } from "../Shell.tsx";
import { Button, ErrorBox, Field, Input } from "../ui.tsx";
import { Checklist } from "./Checklist.tsx";

export function Home() {
  const { me } = useDashboard();
  return me ? <Projects /> : <SignIn />;
}

function Projects() {
  useTitle("Projects");
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { setReveal, projects, reloadProjects } = useDashboard();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (params.get("new")) setOpen(true); }, [params]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const r = await api("POST", "/dashboard/api/projects", { name: String(new FormData(e.currentTarget).get("name")).trim() });
      setReveal({ projectId: r.project.id, key: r.apiKey, name: "Default key" });
      reloadProjects();
      toast("Project created.", "success");
      router.push("/dashboard/projects/" + r.project.id);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  const newButton = <Button primary id="new-project" onClick={() => { setError(""); setOpen(true); }}>New project</Button>;
  return (
    <div className="stack">
      <div className="row">
        <div>
          <h1>Projects</h1>
          <p className="lede">A project is one app that uses KingsAuth wallets. It has its own keys, usage, plan and team.</p>
        </div>
        {projects?.length ? newButton : null}
      </div>

      {projects === null ? <div className="stack" aria-busy="true"><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></div> : null}
      {projects?.length === 0 ? (
        <>
          <EmptyState title="No projects yet" text="Make your first project to get a key for your server." action={newButton} />
          <Checklist projectId={null} />
        </>
      ) : null}
      <p className="ka-label">{projects ? (projects.length === 1 ? "1 project" : `${projects.length} projects`) : "Projects"}</p>
      {projects?.length ? (
        <Table
          label="Your projects"
          columns={[{ key: "name", label: "Project" }, { key: "plan", label: "Plan" }, { key: "use", label: "This month", hideSmall: true }, { key: "role", label: "Your role", hideSmall: true }]}
          rows={projects.map((p) => ({
            name: <Link href={"/dashboard/projects/" + p.id}>{p.name}</Link>,
            plan: <span><Badge kind={p.plan === "pro" ? "solid" : "neutral"}>{p.plan === "pro" ? "Pro" : "Free"}</Badge> {p.disabled ? <Badge kind="danger">Switched off</Badge> : null}</span>,
            use: `${fmtNum(p.usage.count)} of ${fmtNum(p.usage.included)}`,
            role: <Badge kind="quiet">{p.role}</Badge>,
          }))}
        />
      ) : null}

      <Dialog open={open} onClose={() => setOpen(false)} title="New project"
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button primary type="submit" form="new-project-form" disabled={busy}>Create a project</Button></>}>
        <form id="new-project-form" onSubmit={create}>
          <Field label="Project name" hint="Usually the name of your app.">{(p) => <Input {...p} type="text" name="name" maxLength={60} required autoComplete="off" autoFocus aria-invalid={error ? true : undefined} />}</Field>
          <ErrorBox id="p-error" message={error} />
        </form>
      </Dialog>
    </div>
  );
}
