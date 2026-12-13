"use client";
// The design system's components for the Next.js app. The markup and classes
// are the ones in design-system/components/bundle.js; the CSS is the system's.
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useModal } from "./modal.ts";

const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function AnnouncementBar({ children, href, linkText }: { children: ReactNode; href?: string; linkText?: string }) {
  return (
    <div className="ka-announce" role="note">
      <span>{children}</span>
      {href ? <Link href={href}>{linkText ?? "Read more"}</Link> : null}
    </div>
  );
}

export const VersionBadge = ({ version, href }: { version: string; href?: string }) =>
  href ? <a className="ka-version" href={href}>{"v" + version}</a> : <span className="ka-version">{"v" + version}</span>;

export type BadgeKind = "neutral" | "solid" | "quiet" | "success" | "warning" | "danger";
export const Badge = ({ kind = "neutral", children, id }: { kind?: BadgeKind; children: ReactNode; id?: string }) => (
  <span className="ka-badge" data-kind={kind} id={id}>{children}</span>
);
export const Chip = ({ children }: { children: ReactNode }) => <span className="ka-chip">{children}</span>;
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="ka-kbd">{children}</kbd>;

export type CalloutKind = "note" | "tip" | "warning" | "danger" | "success";
export function Callout({ kind = "note", title, children, id }: { kind?: CalloutKind; title?: string; children: ReactNode; id?: string }) {
  return (
    <div className="ka-callout" data-kind={kind} role={kind === "danger" || kind === "warning" ? "alert" : "note"} id={id}>
      <span className="ka-callout-title">{title ?? kind}</span>
      <div className="ka-callout-body">{children}</div>
    </div>
  );
}

export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav className="ka-crumbs" aria-label="Breadcrumb">
      <ol>
        {items.map((it, i) => {
          const last = i === items.length - 1;
          return <li key={i}>{last || !it.href ? <span aria-current={last ? "page" : undefined}>{it.label}</span> : <Link href={it.href}>{it.label}</Link>}</li>;
        })}
      </ol>
    </nav>
  );
}

export function PrevNext({ prev, next }: { prev?: { href: string; title: string } | null; next?: { href: string; title: string } | null }) {
  return (
    <nav className="ka-prevnext" aria-label="Previous and next page">
      {prev ? <Link className="prev" href={prev.href}><span className="ka-label">Previous</span><span className="ka-prevnext-title">{prev.title}</span></Link> : <span />}
      {next ? <Link className="next" href={next.href}><span className="ka-label">Next</span><span className="ka-prevnext-title">{next.title}</span></Link> : null}
    </nav>
  );
}

export function Tabs({ tabs, label, initial }: { tabs: { id: string; label: string; content: ReactNode }[]; label: string; initial?: string }) {
  const [active, setActive] = useState(initial ?? tabs[0]?.id);
  const uid = useId();
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === active);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (n < 0) return;
    e.preventDefault();
    const target = (n + tabs.length) % tabs.length;
    setActive(tabs[target].id);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[target]?.focus();
  };
  return (
    <div className="ka-tabs">
      <div className="ka-tablist" role="tablist" aria-label={label} onKeyDown={onKey}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`${uid}-t-${t.id}`} aria-selected={t.id === active} aria-controls={`${uid}-p-${t.id}`} tabIndex={t.id === active ? 0 : -1} className="ka-tab" onClick={() => setActive(t.id)}>{t.label}</button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`${uid}-p-${t.id}`} aria-labelledby={`${uid}-t-${t.id}`} hidden={t.id !== active} className="ka-tabpanel">{t.content}</div>
      ))}
    </div>
  );
}

export function Dialog({ open, onClose, title, footer, children, labelledBy }: { open: boolean; onClose: () => void; title: string; footer?: ReactNode; children: ReactNode; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useModal(open, onClose, ref);
  if (!open) return null;
  return (
    <div className="ka-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ka-dialog" role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? id} ref={ref}>
        <div className="ka-dialog-head"><h2 className="ka-dialog-title" id={labelledBy ?? id}>{title}</h2></div>
        <div className="ka-dialog-body">{children}</div>
        {footer ? <div className="ka-dialog-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title = "Menu", side = "left", header, children }: { open: boolean; onClose: () => void; title?: string; side?: "left" | "right"; header?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  useModal(open, onClose, ref);
  useEffect(() => {
    if (!open) { setShown(false); return; }
    const raf = requestAnimationFrame(() => setShown(true)); // lets the slide play
    return () => cancelAnimationFrame(raf);
  }, [open]);
  if (!open) return null;
  return (
    <div>
      <div className="ka-drawer-overlay" onMouseDown={onClose} />
      <aside className="ka-drawer" data-open={shown} data-side={side} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="ka-drawer-head">{header}<button type="button" className="ka-btn ka-btn-ghost" onClick={onClose}>Close</button></div>
        <div className="ka-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export type SearchHit = { page: string; title: string; text?: ReactNode; href: string };
export function SearchDialog({ open, onClose, query, onQuery, results, onPick, status }: { open: boolean; onClose: () => void; query: string; onQuery: (q: string) => void; results: SearchHit[]; onPick: (href: string) => void; status?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useModal(open, onClose, ref);
  useEffect(() => setActive(0), [query]);
  if (!open) return null;
  return (
    <div className="ka-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ka-searchdialog" role="dialog" aria-modal="true" aria-label="Search the docs" ref={ref}>
        <input
          className="ka-input"
          type="search"
          placeholder="Search the docs"
          aria-label="Search the docs"
          aria-controls="search-results"
          aria-activedescendant={results.length ? `sr-${active}` : undefined}
          autoComplete="off"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(active + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
            else if (e.key === "Enter" && results[active]) onPick(results[active].href);
          }}
        />
        <ul className="ka-results" role="listbox" id="search-results">
          {query.trim() && !results.length ? <li className="r-snip" style={{ padding: "var(--space-3)" }}>{status ?? `Nothing found for "${query}".`}</li> : null}
          {results.map((r, i) => (
            <li key={r.href + i} role="option" id={`sr-${i}`} aria-selected={i === active}>
              <a href={r.href} onClick={(e) => { e.preventDefault(); onPick(r.href); }}>
                <div className="r-page">{r.page}</div>
                <div className="r-title">{r.title}</div>
                {r.text ? <div className="r-snip">{r.text}</div> : null}
              </a>
            </li>
          ))}
        </ul>
        <div className="ka-searchfoot"><span><Kbd>↑</Kbd> <Kbd>↓</Kbd> to move</span><span><Kbd>Enter</Kbd> to open</span><span><Kbd>Esc</Kbd> to close</span></div>
      </div>
    </div>
  );
}

// ----- Toasts -----
export type ToastKind = "neutral" | "success" | "warning" | "danger";
type ToastItem = { id: number; text: string; kind: ToastKind };
const ToastCtx = createContext<(text: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback((text: string, kind: ToastKind = "neutral") => {
    const id = next.current++;
    setItems((l) => [...l, { id, text, kind }].slice(-4));
    setTimeout(() => dismiss(id), kind === "danger" ? 8000 : 4500);
  }, [dismiss]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="ka-toasts" role="region" aria-label="Notifications">
        {items.map((t) => (
          <div key={t.id} className="ka-toast" data-kind={t.kind} role={t.kind === "danger" ? "alert" : "status"}>
            <span className="ka-toast-text">{t.text}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss the message">Close</button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const EmptyState = ({ title, text, action }: { title: string; text?: string; action?: ReactNode }) => (
  <div className="ka-empty"><h3 className="ka-empty-title">{title}</h3>{text ? <p className="ka-empty-text">{text}</p> : null}{action}</div>
);
export const Skeleton = ({ width = "100%", height = 14 }: { width?: string | number; height?: string | number }) => (
  <span className="ka-skeleton" aria-hidden="true" style={{ width, height }} />
);

export function SidebarGroups({ groups, current, label = "Documentation", onNavigate }: { groups: { title: string; items: { label: string; href: string }[] }[]; current?: string; label?: string; onNavigate?: () => void }) {
  // The group with the current page is open; the others start open too, and stay as the reader leaves them.
  const [open, setOpen] = useState<Record<number, boolean>>({});
  useEffect(() => {
    const i = groups.findIndex((g) => g.items.some((it) => it.href === current));
    if (i >= 0) setOpen((o) => (o[i] !== false ? o : { ...o, [i]: true }));
  }, [current, groups]);
  return (
    <nav className="ka-sidebar" aria-label={label}>
      {groups.map((g, i) => (
        <div key={g.title}>
          <button type="button" className="ka-sidegroup-btn" aria-expanded={open[i] !== false} onClick={() => setOpen({ ...open, [i]: open[i] === false })}>{g.title}</button>
          <ul className="ka-sidelist" hidden={open[i] === false}>
            {g.items.map((it) => (
              <li key={it.href}><Link href={it.href} aria-current={it.href === current ? "page" : undefined} onClick={onNavigate}>{it.label}</Link></li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function ProjectSwitcher({ projects, current, footer }: { projects: { id: string; name: string; href: string }[]; current?: string; footer?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cur = projects.find((p) => p.id === current);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="ka-switcher" ref={ref}>
      <button type="button" className="ka-switcher-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)} id="project-switcher">
        <span>{cur?.name ?? "All projects"}</span><span aria-hidden="true">↕</span>
      </button>
      {open ? (
        <ul className="ka-switcher-list" role="listbox" aria-label="Projects">
          {projects.map((p) => (
            <li key={p.id} role="option" aria-selected={p.id === current}><Link href={p.href} onClick={() => setOpen(false)}>{p.name}</Link></li>
          ))}
          {footer ? <li role="presentation">{footer}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

export function Table({ columns, rows, label, empty }: { columns: { key: string; label: string; num?: boolean; hideSmall?: boolean }[]; rows: Record<string, ReactNode>[]; label: string; empty?: ReactNode }) {
  return (
    <div className="ka-table-wrap ka-table-stack" role="region" tabIndex={0} aria-label={label}>
      <table className="ka-table">
        <thead><tr>{columns.map((c) => <th key={c.key} scope="col" className={cx(c.num && "num", c.hideSmall && "hide-small")}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c.key} data-label={c.label} className={cx(c.num && "num", c.hideSmall && "hide-small")}>{r[c.key]}</td>)}</tr>)}
          {!rows.length && empty ? <tr><td colSpan={columns.length}>{empty}</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}

export const Stat = ({ label, value, hint, id }: { label: string; value: ReactNode; hint?: ReactNode; id?: string }) => (
  <div className="ka-stat"><span className="ka-label">{label}</span><span className="ka-stat-value" id={id}>{value}</span>{hint ? <span className="ka-stat-hint">{hint}</span> : null}</div>
);

export function Marquee({ items, label, reverse }: { items: string[]; label: string; reverse?: boolean }) {
  return (
    <div className="ka-marquee" data-reverse={reverse ? "true" : "false"} role="list" aria-label={label}>
      <div className="ka-marquee-track">
        {items.map((t) => <span key={t} className="ka-chip" role="listitem">{t}</span>)}
        {items.map((t) => <span key={"b" + t} className="ka-chip" aria-hidden="true">{t}</span>)}
      </div>
    </div>
  );
}

export function MockupCard({ title, children, label }: { title?: string; children: ReactNode; label?: string }) {
  return (
    <div className="ka-mock" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="ka-mock-bar"><i /><i /><i />{title ? <span>{title}</span> : null}</div>
      <div className="ka-mock-body">{children}</div>
    </div>
  );
}

export type { ComponentProps };
