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
  }, [pageKey]);

  useEffect(() => {
    const onClick = async (e: MouseEvent) => {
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
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
