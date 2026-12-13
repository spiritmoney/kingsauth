"use client";
import { useEffect, useState } from "react";

// Dark is the default. The inline script in the layout's head has already set
// data-theme from the saved choice before the page paints; this button only
// reads it back and changes it.
export function ThemeToggle({ className = "navlink" }: { className?: string }) {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.dataset.theme === "light"), []);
  return (
    <button
      type="button"
      className={className}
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
