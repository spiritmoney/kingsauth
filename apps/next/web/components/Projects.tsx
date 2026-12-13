"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api, fmtNum } from "./api.ts";
import { SignIn } from "./SignIn.tsx";
import { useDashboard, useTitle } from "./Shell.tsx";
import { Button, ErrorBox, Field, Input } from "./ui.tsx";

export function Home() {
  const { me } = useDashboard();
  return me ? <Projects /> : <SignIn />;
}

function Projects() {
  useTitle("Projects");
  const router = useRouter();
  const { setReveal } = useDashboard();
  const [projects, setProjects] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("GET", "/dashboard/api/projects").then((r) => setProjects(r.projects), (e) => setLoadError(e.message));
  }, []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const r = await api("POST", "/dashboard/api/projects", { name: String(new FormData(e.currentTarget).get("name")).trim() });
      setReveal({ projectId: r.project.id, key: r.apiKey, name: "Default key" });
      router.push("/dashboard/projects/" + r.project.id);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <div>
      <h1>Your projects</h1>
      <p className="lede">A project is one app that uses KingsAuth wallets. It has its own keys, usage, plan and team.</p>
      <div className="card">
        <h2>New project</h2>
        <ErrorBox id="p-error" message={error} />
        <form className="inline" onSubmit={create}>
          <Field label="Project name">{(p) => <Input {...p} type="text" name="name" maxLength={60} required autoComplete="off" />}</Field>
          <Button type="submit" primary disabled={busy}>Create a project</Button>
        </form>
      </div>
      {loadError ? <ErrorBox message={loadError} /> : null}
      {projects === null && !loadError ? <p className="loading" role="status">Loading your projects…</p> : null}
      {projects?.length ? (
        <ul className="grid" role="list">
          {projects.map((p) => (
            <li key={p.id}>
              <Link className="card" href={"/dashboard/projects/" + p.id}>
                <h3>{p.name}</h3>
                <p className="small">
                  <span className={"tag" + (p.plan === "pro" ? " solid" : "")}>{p.plan === "pro" ? "Pro" : "Free"}</span>{" "}
                  {p.disabled ? <span className="tag solid">Switched off</span> : null}
                </p>
                <p className="muted small">{`${fmtNum(p.usage.count)} of ${fmtNum(p.usage.included)} transactions in ${p.usage.month}`}</p>
                <p className="muted small">{"Your role: " + p.role}</p>
              </Link>
            </li>
          ))}
        </ul>
      ) : projects ? <p className="muted">No projects yet. Make your first one above.</p> : null}
    </div>
  );
}
