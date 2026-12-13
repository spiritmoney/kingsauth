"use client";
import { useEffect, useState } from "react";

/** One theme for every area. The choice is kept in this browser under "ka-theme" and applied from the head before the page paints. */
export function ThemeToggle({ drawer }: { drawer?: boolean }) {
  const [light, setLight] = useState(false);
  useEffect(() => {
    const read = () => setLight(document.documentElement.dataset.theme === "light");
    read();
    // The top bar and the menu drawer each have a toggle; both follow the page's theme.
    const watch = new MutationObserver(read);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, []);
  return (
    <button
      type="button"
      className={drawer ? "ka-btn ka-btn-ghost drawer-link" : "navlink"}
      id={drawer ? "theme-drawer" : "theme"}
      aria-label={light ? "Switch to the dark theme" : "Switch to the light theme"}
      onClick={() => {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem("ka-theme", next); } catch { /* not kept */ }
      }}
    >
      {light ? "dark" : "light"}
    </button>
  );
}
