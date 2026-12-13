// Dark is the default. The choice is kept in this browser and set before the
// page paints, so there is no flash. Loaded from the head, so it runs first.
(() => {
  let saved = null;
  try { saved = localStorage.getItem("ka-theme"); } catch { /* storage blocked: stay on the default */ }
  document.documentElement.dataset.theme = saved === "light" ? "light" : "dark";
  addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("theme");
    if (!button) return;
    const draw = () => {
      const light = document.documentElement.dataset.theme === "light";
      button.textContent = light ? "dark" : "light";
      button.setAttribute("aria-label", light ? "Switch to the dark theme" : "Switch to the light theme");
    };
    draw();
    button.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("ka-theme", next); } catch { /* not kept */ }
      draw();
    });
  });
})();
