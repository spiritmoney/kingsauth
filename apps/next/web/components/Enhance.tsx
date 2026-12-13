"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Makes the server-rendered page a little livelier: the copy buttons appear
 * (they are hidden without JavaScript) and put the code on the clipboard, and
 * the menu closes when a page is chosen. Renders nothing.
 */
export function Enhance() {
  const pageKey = usePathname();
  useEffect(() => {
    for (const btn of document.querySelectorAll<HTMLButtonElement>("button.copy")) btn.hidden = false;
    document.body.classList.remove("nav-open");
    const saved = localStorage.getItem("ka-tab");
    if (saved) pickTab(saved);
  }, [pageKey]);

  useEffect(() => {
    const onClick = async (e: MouseEvent) => {
      const tab = (e.target as Element).closest<HTMLButtonElement>("button.ka-tab[data-tab]");
      if (tab && tab.closest("[data-tabgroup]")) {
        pickTab(tab.dataset.tab!, tab.closest("[data-tabgroup]")!);
        try { localStorage.setItem("ka-tab", tab.dataset.tab!); } catch {}
        return;
      }
      const anchor = (e.target as Element).closest<HTMLAnchorElement>("a.anchor");
      if (anchor) {
        const url = new URL(anchor.getAttribute("href")!, location.href).href;
        navigator.clipboard?.writeText(url).catch(() => {});
        return;
      }
      const btn = (e.target as Element).closest<HTMLButtonElement>("button.copy");
      if (!btn) return;
      const code = btn.closest(".ka-code")!.querySelector("code")!;
      try {
        await navigator.clipboard.writeText(code.textContent ?? "");
        btn.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
        btn.textContent = "Press Ctrl+C";
      }
      btn.dataset.done = "1";
      setTimeout(() => { btn.textContent = "Copy"; delete btn.dataset.done; }, 1800);
    };
    const onKey = (e: KeyboardEvent) => {
      const tab = (e.target as Element).closest?.<HTMLButtonElement>("button.ka-tab");
      if (!tab || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      const tabs = [...tab.parentElement!.querySelectorAll<HTMLButtonElement>("button.ka-tab")];
      const to = tabs[(tabs.indexOf(tab) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      to.focus();
      to.click();
      e.preventDefault();
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);
  return null;
}

/** Show the named tab in every group that has it (or only in `only`). */
function pickTab(id: string, only?: Element) {
  const groups = only ? [only] : [...document.querySelectorAll("[data-tabgroup]")];
  for (const g of groups) {
    const tabs = [...g.querySelectorAll<HTMLButtonElement>(":scope > .ka-tablist > .ka-tab")];
    if (!tabs.some((t) => t.dataset.tab === id)) continue;
    for (const t of tabs) {
      const on = t.dataset.tab === id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    }
    for (const p of g.querySelectorAll<HTMLElement>(":scope > .ka-tabpanel")) p.hidden = p.dataset.tab !== id;
  }
}
