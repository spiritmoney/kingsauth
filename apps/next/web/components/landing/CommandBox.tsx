"use client";
import { useEffect, useId, useState } from "react";
import { copyText } from "../docs/copy";

const TERMINAL = "npx kingsauth init";
const prompt = (origin: string) => `Add KingsAuth to this app.
1. Read ${origin}/llms.txt first. It lists every page of the docs.
2. Run: npx kingsauth init --yes
3. Run: npx kingsauth migrate
4. Run: npx kingsauth doctor --json and fix anything it reports.
5. Build sign-in and sign-up screens that call the routes under /api/auth.
Do not invent options. Use only what the docs describe.`;
const LLMS = "/llms.txt";

const tabs = (origin: string) => [
  { id: "terminal", label: "Terminal", text: TERMINAL, hint: "Your developer types this one line in the app's folder. It looks at how the app is built and adds the sign-in pieces. You will need a Postgres database; the Quickstart shows how." },
  { id: "ai", label: "AI prompt", text: prompt(origin), hint: "Paste this into your coding agent." },
  { id: "llms", label: "llms.txt", text: origin + LLMS, hint: "A plain-text map of these docs that AI assistants can read." },
];

/** The hero command box: three tabs and a copy button. */
export function CommandBox({ id }: { id?: string }) {
  const [tab, setTab] = useState("terminal");
  const [done, setDone] = useState("");
  const uid = useId();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(location.origin), []);
  const tabs_ = tabs(origin);
  const cur = tabs_.find((t) => t.id === tab)!;
  const copy = async () => {
    setDone((await copyText(cur.text)) ? "Copied" : "Press Ctrl+C");
    setTimeout(() => setDone(""), 1800);
  };
  return (
    <div className="cmdbox" id={id}>
      <div className="ka-tablist" role="tablist" aria-label="Ways to start">
        {tabs_.map((t) => (
          <button key={t.id} type="button" role="tab" className="ka-tab" id={`${uid}-${t.id}`} aria-selected={tab === t.id} aria-controls={`${uid}-panel`} tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              const i = tabs_.findIndex((x) => x.id === tab);
              const n = tabs_[(i + (e.key === "ArrowRight" ? 1 : tabs_.length - 1)) % tabs_.length];
              setTab(n.id);
              document.getElementById(`${uid}-${n.id}`)?.focus();
            }}>{t.label}</button>
        ))}
      </div>
      <div className="ka-code cmd-panel" role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-${tab}`}>
        <div className="code-bar">
          <span className="ka-label">{cur.hint}</span>
          <button type="button" className="ka-btn ka-btn-secondary" onClick={copy}>{done || "Copy"}</button>
        </div>
        <pre><code>{cur.text}</code></pre>
      </div>
    </div>
  );
}
