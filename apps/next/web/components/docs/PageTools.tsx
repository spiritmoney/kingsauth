"use client";
import { useEffect, useRef, useState } from "react";
import { copyText } from "./copy";

/** Copy as Markdown, Open in ChatGPT / Claude, Edit on GitHub. */
export function PageTools({ markdownPath, editUrl, pageUrl }: { markdownPath: string; editUrl: string; pageUrl: string }) {
  const [state, setState] = useState("Copy as Markdown");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const copy = async () => {
    try {
      const text = await (await fetch(markdownPath)).text();
      setState((await copyText(text)) ? "Copied" : "Press Ctrl+C");
    } catch { setState("Could not copy"); }
    setTimeout(() => setState("Copy as Markdown"), 1800);
  };
  const ask = (typeof location === "undefined" ? "" : encodeURIComponent(`Read ${new URL(pageUrl, location.origin).href} and answer questions about it.`));
  return (
    <div className="page-tools" ref={box}>
      <button type="button" className="ka-btn ka-btn-ghost" onClick={copy}>{state}</button>
      <div className="menu-wrap">
        <button type="button" className="ka-btn ka-btn-ghost" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>Open in…</button>
        {open ? (
          <ul className="menu" role="menu">
            <li role="none"><a role="menuitem" href={`https://chatgpt.com/?q=${ask}`} target="_blank" rel="noopener">ChatGPT</a></li>
            <li role="none"><a role="menuitem" href={`https://claude.ai/new?q=${ask}`} target="_blank" rel="noopener">Claude</a></li>
            <li role="none"><a role="menuitem" href={markdownPath}>View as Markdown</a></li>
          </ul>
        ) : null}
      </div>
      <a className="ka-btn ka-btn-ghost" href={editUrl} target="_blank" rel="noopener">Edit on GitHub</a>
    </div>
  );
}
