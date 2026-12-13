"use client";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SearchDialog, type SearchHit } from "../ds/index.tsx";

type Entry = { p: string; t: string; h: string; id: string; x: string };
const Ctx = createContext<{ open: () => void }>({ open() {} });
export const useSearch = () => useContext(Ctx);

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
      if (x.includes(term)) part += 1 + Math.min(3, x.split(term).length - 1) * 0.3;
      if (!part) { ok = false; break; }
      score += part;
    }
    if (ok) hits.push({ s, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 8);
}

/** The matching text with the search words underlined. Built as elements, never as HTML. */
function snippet(text: string, terms: string[]): ReactNode {
  const low = text.toLowerCase();
  let at = -1;
  for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const start = Math.max(0, at - 40);
  const part = text.slice(start, start + 140);
  const bits = terms.length ? part.split(new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi")) : [part];
  return <>{start > 0 ? "… " : ""}{bits.map((b, i) => (i % 2 ? <mark key={i}>{b}</mark> : b))}{start + 140 < text.length ? " …" : ""}</>;
}

/** The search dialog, opened from anywhere with Ctrl or Command K (or "/" outside a field), or from the search button. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [index, setIndex] = useState<Entry[] | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const load = useCallback(() => (loading.current ??= fetch("/docs/search-index.json").then((r) => r.json()).then(setIndex).catch(() => setIndex([]))), []);

  const show = useCallback(() => { setOpen(true); load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || (document.activeElement as HTMLElement | null)?.isContentEditable;
      if ((e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        show();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [show]);

  const terms = words(q);
  const results: SearchHit[] = useMemo(
    () => (index && q.trim() ? search(index, q).map(({ s }) => ({ page: s.t, title: s.h, text: snippet(s.x, terms), href: `${s.p}${s.id ? "#" + s.id : ""}` })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, q],
  );
  const value = useMemo(() => ({ open: show }), [show]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <SearchDialog
        open={open}
        onClose={() => { setOpen(false); setQ(""); }}
        query={q}
        onQuery={setQ}
        results={results}
        status={index === null ? "Loading the search…" : undefined}
        onPick={(href) => { setOpen(false); setQ(""); router.push(href); }}
      />
    </Ctx.Provider>
  );
}
