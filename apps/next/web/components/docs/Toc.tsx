"use client";
import { useEffect, useState } from "react";

export function Toc({ items }: { items: { id: string; text: string }[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[];
    if (!els.length || !("IntersectionObserver" in window)) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting);
      const first = els.find((el) => seen.get(el.id));
      if (first) setActive(first.id);
    }, { rootMargin: "-80px 0px -65% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items]);
  return (
    <nav className="toc" aria-label="On this page">
      <h2 className="ka-label">On this page</h2>
      <ul>{items.map((h) => <li key={h.id}><a href={`#${h.id}`} aria-current={active === h.id ? "true" : undefined}>{h.text}</a></li>)}</ul>
    </nav>
  );
}
