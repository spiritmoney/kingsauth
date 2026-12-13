"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

/**
 * The first-run checklist. Creating a project and a key are known from the
 * data; the other two are known when the first wallet transaction has been
 * counted, or when the person ticks them off.
 */
export function Checklist({ projectId, hasKey = false, used = 0 }: { projectId: string | null; hasKey?: boolean; used?: number }) {
  const store = "ka-checklist-" + (projectId ?? "none");
  const [ticked, setTicked] = useState<string[]>([]);
  useEffect(() => { try { setTicked(JSON.parse(localStorage.getItem(store) ?? "[]")); } catch { /* none */ } }, [store]);
  const toggle = (id: string) => {
    const next = ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id];
    setTicked(next);
    try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* not kept */ }
  };
  const steps = [
    { id: "project", title: "Create a project", text: "One project for each app.", done: !!projectId },
    { id: "key", title: "Create a key", text: "Your server uses it to report usage and ask for its plan.", done: hasKey },
    { id: "install", title: "Install the package", text: "npm install kingsauth pg, then follow the Quickstart.", done: ticked.includes("install"), manual: true, href: "/docs/setup" },
    { id: "wallet", title: "Make your first wallet", text: "Your first wallet transaction shows up in Usage.", done: used > 0 || ticked.includes("wallet"), manual: used === 0, href: "/docs/wallets" },
  ];
  const done = steps.filter((s) => s.done).length;
  if (projectId && done === steps.length) return null;
  return (
    <section className="checklist" aria-labelledby="checklist-h" id="checklist">
      <div className="row"><h2 id="checklist-h">Get started</h2><span className="muted small">{done} of {steps.length} done</span></div>
      <ol>
        {steps.map((s) => (
          <li key={s.id} data-done={s.done}>
            <span className="check" aria-hidden="true">{s.done ? "✓" : ""}</span>
            <div>
              <strong>{s.title}</strong>
              <span className="muted small">{s.text}{s.href ? <> <Link href={s.href}>Open the guide</Link></> : null}</span>
            </div>
            {s.manual && projectId ? <button type="button" className="ka-btn ka-btn-ghost" aria-pressed={s.done} onClick={() => toggle(s.id)}>{s.done ? "Undo" : "Mark done"}</button> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
