"use client";
import { useEffect, useState } from "react";

/** One theme for every area. The choice is kept in this browser under "ka-theme" and applied from the head before the page paints. */
export function ThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.dataset.theme === "light"), []);
  return (
    <button
      type="button"
      className="navlink"
      id="theme"
      aria-label={light ? "Switch to the dark theme" : "Switch to the light theme"}
      onClick={() => {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem("ka-theme", next); } catch { /* not kept */ }
        setLight(!light);
      }}
    >
      {light ? "dark" : "light"}
    </button>
  );
}
