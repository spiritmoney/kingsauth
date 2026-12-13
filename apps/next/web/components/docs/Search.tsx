"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Entry = { p: string; t: string; h: string; id: string; x: string };

const words = (q: string) => q.toLowerCase().split(/[^\p{L}\p{N}_/.-]+/u).filter(Boolean);

function search(index: Entry[], q: string) {
  const terms = words(q);
  if (!terms.length) return [];
  const hits: { s: Entry; score: number }[] = [];
  for (const s of index) {
    const h = s.h.toLowerCase(), t = s.t.toLowerCase(), x = s.x.toLowerCase();
    let score = 0;
    let ok = true;
    for (const term of terms) {
      let part = 0;
      if (h.includes(term)) part += 6;
      if (t.includes(term)) part += 2;
      if (x.indexOf(term) >= 0) part += 1 + Math.min(3, x.split(term).length - 1) * 0.3;
      if (!part) { ok = false; break; }
      score += part;
    }
    if (ok) hits.push({ s, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 8);
}

/** The matching text, with the search words marked. Built as elements, never as HTML. */
function Snippet({ text, terms }: { text: string; terms: string[] }) {
  const low = text.toLowerCase();
  let at = -1;
  for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const start = Math.max(0, at - 40);
  const part = text.slice(start, start + 140);
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const bits = terms.length ? part.split(pattern) : [part];
  return (
    <>
      {start > 0 ? "… " : ""}
      {bits.map((b, i) => (i % 2 ? <mark key={i}>{b}</mark> : b))}
      {start + 140 < text.length ? " …" : ""}
    </>
  );
}

export function Search() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<Entry[] | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);

  const load = () => (loading.current ??= fetch("/docs/search-index.json").then((r) => r.json()).then(setIndex).catch(() => setIndex([])));
  const hits = index && q.trim() ? search(index, q) : [];
  const terms = words(q);
  const href = (s: Entry) => `${s.p}${s.id ? "#" + s.id : ""}`;
  const close = () => { setOpen(false); setActive(-1); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName ?? "";
      if ((e.key === "/" || (e.key === "k" && (e.ctrlKey || e.metaKey))) && !/^(input|textarea)$/i.test(tag)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => { if (!(e.target as Element).closest(".search")) close(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("click", onClick); };
  }, []);

  const go = (s: Entry) => { close(); setQ(""); router.push(href(s)); };
  const showList = open && q.trim() !== "" && index !== null;

  return (
    <div className="search" role="search">
      <label className="ka-label visually-hidden" htmlFor="q">Search the docs</label>
      <input
        id="q"
        ref={input}
        className="ka-input"
        type="search"
        placeholder="Search the docs   (press /)"
        autoComplete="off"
        aria-controls="results"
        aria-expanded={showList}
        aria-activedescendant={active >= 0 ? `r${active}` : undefined}
        value={q}
        onFocus={load}
        onChange={async (e) => { setQ(e.target.value); setActive(-1); setOpen(true); await load(); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (hits.length) setActive((active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
          } else if (e.key === "Enter") {
            const target = hits[active >= 0 ? active : 0];
            if (target) go(target.s);
          } else if (e.key === "Escape") { setQ(""); close(); }
        }}
      />
      <ul id="results" className="results" role="listbox" hidden={!showList}>
        {showList && !hits.length ? <li className="none">{`Nothing found for "${q}".`}</li> : null}
        {showList && hits.map(({ s }, i) => (
          <li key={s.p + s.id} role="option" id={`r${i}`} aria-selected={i === active}>
            <a href={href(s)} onClick={(e) => { e.preventDefault(); go(s); }}>
              <div className="r-page">{s.t}</div>
              <div className="r-title">{s.h}</div>
              <div className="r-snip"><Snippet text={s.x} terms={terms} /></div>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
