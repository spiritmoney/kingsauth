"use client";
import { useEffect, useState } from "react";
import { Drawer } from "../ds/index.tsx";
import { copyText } from "../docs/copy.ts";

/**
 * "Ask AI": there is no AI service behind it. It opens a panel that points an
 * assistant at the docs: the two files written for assistants, and a button that
 * copies the page being read.
 */
export function AskAIButton({ markdownPath }: { markdownPath?: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  async function copyPage() {
    if (!markdownPath) return;
    try {
      const text = await (await fetch(markdownPath)).text();
      setNote((await copyText(text)) ? "Copied. Paste it into your assistant." : "Could not copy. Open the Markdown copy and copy it by hand.");
    } catch { setNote("Could not load the page."); }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "i" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); setNote(""); setOpen(true); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button type="button" className="navlink ask-ai" aria-keyshortcuts="Control+I Meta+I" onClick={() => { setNote(""); setOpen(true); }}>ask ai <span className="ka-kbd" aria-hidden="true">⌘I</span></button>
      <Drawer open={open} onClose={() => setOpen(false)} side="right" title="Ask AI">
        <h2 className="drawer-title">Ask your AI assistant</h2>
        <p className="muted">KingsAuth has no assistant of its own. These give the one you already use the whole docs, so it can answer from them.</p>
        <a className="ka-btn ka-btn-secondary" href="/llms.txt">Open llms.txt</a>
        <p className="ka-hint">A short map of the docs. Give an assistant this link first.</p>
        <a className="ka-btn ka-btn-secondary" href="/llms-full.txt">Open llms-full.txt</a>
        <p className="ka-hint">Every page in one file, for assistants that read a lot at once.</p>
        {markdownPath ? <button type="button" className="ka-btn" onClick={copyPage}>Copy page for your AI assistant</button> : null}
        <p className="ka-hint" role="status">{note || (markdownPath ? "Copies this page as Markdown." : "Open a docs page to copy it.")}</p>
      </Drawer>
    </>
  );
}
