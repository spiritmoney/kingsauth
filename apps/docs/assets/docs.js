// Search, copy buttons, menu button. No libraries; the page reads fine without it.
(() => {
  const root = document.body.dataset.root || ".";

  // Copy buttons on every code block.
  for (const btn of document.querySelectorAll("button.copy")) {
    btn.hidden = false;
    btn.addEventListener("click", async () => {
      const code = btn.closest(".ka-code").querySelector("code").textContent;
      try {
        await navigator.clipboard.writeText(code);
        btn.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(btn.closest(".ka-code").querySelector("code"));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        btn.textContent = "Press Ctrl+C";
      }
      btn.dataset.done = "1";
      setTimeout(() => { btn.textContent = "Copy"; delete btn.dataset.done; }, 1800);
    });
  }

  // Menu on small screens.
  const menu = document.querySelector(".menu-button");
  menu.addEventListener("click", () => {
    const open = document.body.classList.toggle("nav-open");
    menu.setAttribute("aria-expanded", String(open));
  });

  // Search.
  const input = document.getElementById("q");
  const list = document.getElementById("results");
  let index = null;
  let loading = null;
  let active = -1;
  const load = () => (loading ||= fetch(`${root}/assets/search-index.json`).then((r) => r.json()).then((j) => (index = j)).catch(() => (index = [])));

  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const words = (q) => q.toLowerCase().split(/[^\p{L}\p{N}_/.-]+/u).filter(Boolean);

  function search(q) {
    const terms = words(q);
    if (!terms.length) return [];
    const hits = [];
    for (const s of index) {
      const h = s.h.toLowerCase(), t = s.t.toLowerCase(), x = s.x.toLowerCase();
      let score = 0;
      let ok = true;
      for (const term of terms) {
        let part = 0;
        if (h.includes(term)) part += 6;
        if (t.includes(term)) part += 2;
        const at = x.indexOf(term);
        if (at >= 0) part += 1 + Math.min(3, x.split(term).length - 1) * 0.3;
        if (!part) { ok = false; break; }
        score += part;
      }
      if (ok) hits.push({ s, score });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, 8);
  }

  function snippet(text, terms) {
    const low = text.toLowerCase();
    let at = -1;
    for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
    const start = Math.max(0, at - 40);
    let part = text.slice(start, start + 140);
    let html = esc(part);
    for (const t of terms) html = html.replace(new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
    return (start > 0 ? "… " : "") + html + (start + 140 < text.length ? " …" : "");
  }

  function show(q) {
    list.replaceChildren();
    active = -1;
    if (!q.trim()) { list.hidden = true; input.setAttribute("aria-expanded", "false"); return; }
    const terms = words(q);
    const hits = search(q);
    if (!hits.length) {
      const li = document.createElement("li");
      li.className = "none";
      li.textContent = `Nothing found for "${q}".`;
      list.append(li);
    }
    hits.forEach(({ s }, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.id = `r${i}`;
      const a = document.createElement("a");
      a.href = `${root}/${s.p}${s.id ? "#" + s.id : ""}`;
      a.innerHTML = `<div class="r-page">${esc(s.t)}</div><div class="r-title">${esc(s.h)}</div><div class="r-snip">${snippet(s.x, terms)}</div>`;
      li.append(a);
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function move(d) {
    const items = [...list.querySelectorAll("li[role=option]")];
    if (!items.length) return;
    active = (active + d + items.length) % items.length;
    items.forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    input.setAttribute("aria-activedescendant", items[active].id);
    items[active].scrollIntoView({ block: "nearest" });
  }

  input.addEventListener("focus", load);
  input.addEventListener("input", async () => { await load(); show(input.value); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") {
      const items = list.querySelectorAll("li[role=option] a");
      const target = items[active >= 0 ? active : 0];
      if (target) location.href = target.href;
    } else if (e.key === "Escape") { input.value = ""; show(""); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) show(""); });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "/" || (e.key === "k" && (e.ctrlKey || e.metaKey))) && !/^(input|textarea)$/i.test(document.activeElement.tagName)) {
      e.preventDefault();
      input.focus();
    }
  });
})();
