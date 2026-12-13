/* @ds-bundle: {"format":4,"namespace":"KingsAuth","components":[{"name":"Button"},{"name":"TextField"},{"name":"Logo"},{"name":"SectionLabel"},{"name":"FeatureGrid"},{"name":"SignInCard"},{"name":"CodePanel"},{"name":"TopBar"},{"name":"AnnouncementBar"},{"name":"VersionBadge"},{"name":"Badge"},{"name":"Chip"},{"name":"Callout"},{"name":"Breadcrumbs"},{"name":"PrevNext"},{"name":"Tabs"},{"name":"Dialog"},{"name":"Drawer"},{"name":"SearchDialog"},{"name":"Toast"},{"name":"EmptyState"},{"name":"Skeleton"},{"name":"Sidebar"},{"name":"ProjectSwitcher"},{"name":"Table"},{"name":"Stat"},{"name":"Marquee"},{"name":"MockupCard"}]} */
(function () {
  var React = window.React;
  var h = React.createElement;

  function cx() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) out.push(arguments[i]);
    return out.join(" ");
  }
  function omit(obj, keys) {
    var out = {};
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && keys.indexOf(k) < 0) out[k] = obj[k];
    return out;
  }

  // The mark: six large blocks, two per stroke, 4px gaps, on a 76 x 84 grid.
  var MARK = [
    [0, 0, 24, 40], [0, 44, 24, 40],
    [28, 16, 24, 24], [52, 0, 24, 24],
    [28, 44, 24, 24], [52, 60, 24, 24]
  ];

  function Mark(props) {
    var size = props.size || 32;
    return h("svg", { viewBox: "0 0 76 84", width: size, height: Math.round(size * 84 / 76), role: "img", "aria-label": "KingsAuth logo", fill: "currentColor", style: { display: "block" } },
      MARK.map(function (r, i) { return h("rect", { key: i, x: r[0], y: r[1], width: r[2], height: r[3] }); }));
  }

  function Logo(props) {
    var size = props.size || 32;
    var word = props.wordmark !== false;
    return h("span", { className: cx("ka-logo", props.className) },
      h(Mark, { size: size }),
      word ? h("span", { className: "ka-logo-word", style: { fontSize: Math.round(size * 0.7) + "px" } }, "kingsauth") : null);
  }

  function Button(props) {
    var variant = props.variant || "primary";
    var rest = omit(props, ["variant", "block", "className", "children"]);
    return h("button", Object.assign({ type: "button" }, rest, {
      className: cx("ka-btn", variant !== "primary" && "ka-btn-" + variant, props.block && "ka-btn-block", props.className)
    }), props.children);
  }

  var fieldCount = 0;
  function TextField(props) {
    var idRef = React.useRef(props.id || "ka-field-" + (++fieldCount));
    var id = idRef.current;
    var rest = omit(props, ["label", "hint", "id", "className"]);
    return h("div", { className: cx("ka-field", props.className) },
      props.label ? h("label", { className: "ka-label", htmlFor: id }, props.label) : null,
      h("input", Object.assign({ type: "text" }, rest, { id: id, className: "ka-input" })),
      props.hint ? h("span", { className: "ka-hint" }, props.hint) : null);
  }

  function SectionLabel(props) {
    var text = props.number ? props.number + " / " + props.children : props.children;
    return h("span", { className: cx("ka-label", props.className) }, text);
  }

  function FeatureGrid(props) {
    var items = props.items || [];
    return h("div", { className: cx("ka-features", props.className) },
      items.map(function (it, i) {
        var n = i + 1;
        return h("div", { className: "ka-cell", key: i },
          h("span", { className: "ka-cell-num" }, n < 10 ? "0" + n : String(n)),
          h("span", { className: "ka-cell-title" }, it.title),
          h("span", { className: "ka-cell-text" }, it.description));
      }));
  }

  function SignInCard(props) {
    var title = props.title || "Sign in";
    var text = props.description || "Use KingsChat or your email to continue.";
    var showEmail = props.email !== false;
    return h("div", { className: cx("ka-card", props.className), style: props.style },
      h(Mark, { size: 32 }),
      h("h2", { className: "ka-card-title" }, title),
      h("p", { className: "ka-card-text" }, text),
      h(Button, { variant: "outline", block: true, onClick: props.onKingsChat }, "Continue with KingsChat"),
      showEmail ? h("div", { className: "ka-divider" }, h("span", { className: "ka-label" }, "or")) : null,
      showEmail ? h(TextField, { label: "Email", type: "email", placeholder: "user@email.com", autoComplete: "email" }) : null,
      showEmail ? h(Button, { variant: "secondary", block: true, onClick: props.onEmail }, "Continue with email") : null,
      showEmail ? h("span", { className: "ka-hint" }, "Password, one-time code or magic link.") : null);
  }

  function CodePanel(props) {
    return h("div", { className: cx("ka-code", props.className) },
      props.title ? h("span", { className: "ka-label" }, props.title) : null,
      h("pre", null, props.code || props.children));
  }

  function TopBar(props) {
    var links = props.links || ["readme", "docs", "wallets", "sign-in"];
    return h("header", { className: cx("ka-topbar", props.className) },
      h(Logo, { size: 20 }),
      h("nav", null, links.map(function (l, i) {
        return h("a", { key: i, href: "#", "aria-current": props.current === l ? "page" : undefined }, l);
      })));
  }

  // ----- Site components (reference rendering; the Next.js app mirrors this markup) -----
  var useState = React.useState, useEffect = React.useEffect, useRef = React.useRef;

  function AnnouncementBar(props) {
    return h("div", { className: cx("ka-announce", props.className), role: "note" }, props.children, props.href ? h("a", { href: props.href }, props.linkText || "Read more") : null);
  }
  function VersionBadge(props) { return h(props.href ? "a" : "span", { className: cx("ka-version", props.className), href: props.href }, "v" + props.version); }
  function Badge(props) { return h("span", { className: cx("ka-badge", props.className), "data-kind": props.kind || "neutral" }, props.children); }
  function Chip(props) {
    var tag = props.onClick ? "button" : "span";
    return h(tag, { className: cx("ka-chip", props.className), type: props.onClick ? "button" : undefined, onClick: props.onClick, "aria-pressed": props.onClick ? !!props.pressed : undefined }, props.children);
  }
  function Callout(props) {
    var kind = props.kind || "note";
    return h("div", { className: cx("ka-callout", props.className), "data-kind": kind, role: kind === "danger" || kind === "warning" ? "alert" : "note" },
      h("span", { className: "ka-callout-title" }, props.title || kind),
      h("div", { className: "ka-callout-body" }, props.children));
  }
  function Breadcrumbs(props) {
    var items = props.items || [];
    return h("nav", { className: cx("ka-crumbs", props.className), "aria-label": "Breadcrumb" },
      h("ol", null, items.map(function (it, i) {
        var last = i === items.length - 1;
        return h("li", { key: i }, last || !it.href ? h("span", { "aria-current": last ? "page" : undefined }, it.label) : h("a", { href: it.href }, it.label));
      })));
  }
  function PrevNext(props) {
    return h("nav", { className: cx("ka-prevnext", props.className), "aria-label": "Previous and next page" },
      props.prev ? h("a", { className: "prev", href: props.prev.href }, h("span", { className: "ka-label" }, "Previous"), h("span", { className: "ka-prevnext-title" }, props.prev.title)) : h("span"),
      props.next ? h("a", { className: "next", href: props.next.href }, h("span", { className: "ka-label" }, "Next"), h("span", { className: "ka-prevnext-title" }, props.next.title)) : null);
  }
  function Tabs(props) {
    var tabs = props.tabs || [];
    var s = useState(props.initial || (tabs[0] && tabs[0].id)); var active = props.value || s[0];
    function pick(id) { s[1](id); if (props.onChange) props.onChange(id); }
    function onKey(e) {
      var i = tabs.findIndex(function (t) { return t.id === active; });
      var n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
      if (n < 0) return; e.preventDefault(); n = (n + tabs.length) % tabs.length; pick(tabs[n].id);
      var el = e.currentTarget.querySelectorAll("[role=tab]")[n]; if (el) el.focus();
    }
    return h("div", { className: cx("ka-tabs", props.className) },
      h("div", { className: "ka-tablist", role: "tablist", "aria-label": props.label, onKeyDown: onKey }, tabs.map(function (t) {
        return h("button", { key: t.id, type: "button", role: "tab", id: "tab-" + t.id, "aria-selected": t.id === active, "aria-controls": "panel-" + t.id, tabIndex: t.id === active ? 0 : -1, className: "ka-tab", onClick: function () { pick(t.id); } }, t.label);
      })),
      tabs.map(function (t) { return h("div", { key: t.id, role: "tabpanel", id: "panel-" + t.id, "aria-labelledby": "tab-" + t.id, hidden: t.id !== active, className: "ka-tabpanel" }, t.content); }));
  }
  function useModal(open, onClose, ref) {
    useEffect(function () {
      if (!open) return;
      var prev = document.activeElement; var overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
      var node = ref.current; var f = node && node.querySelector("input,button,a[href],[tabindex]:not([tabindex='-1'])"); if (f) f.focus();
      function key(e) {
        if (e.key === "Escape") { onClose(); return; }
        if (e.key !== "Tab" || !node) return;
        var items = node.querySelectorAll("input,button:not([disabled]),a[href],select,textarea,[tabindex]:not([tabindex='-1'])"); if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      document.addEventListener("keydown", key);
      return function () { document.removeEventListener("keydown", key); document.body.style.overflow = overflow; if (prev && prev.focus) prev.focus(); };
    }, [open]);
  }
  function Dialog(props) {
    var ref = useRef(null); useModal(props.open, props.onClose, ref);
    if (!props.open) return null;
    return h("div", { className: "ka-overlay", onMouseDown: function (e) { if (e.target === e.currentTarget) props.onClose(); } },
      h("div", { className: cx("ka-dialog", props.className), role: "dialog", "aria-modal": "true", "aria-labelledby": "ka-dialog-title", ref: ref },
        h("div", { className: "ka-dialog-head" }, h("h2", { className: "ka-dialog-title", id: "ka-dialog-title" }, props.title)),
        h("div", { className: "ka-dialog-body" }, props.children),
        props.footer ? h("div", { className: "ka-dialog-foot" }, props.footer) : null));
  }
  function Drawer(props) {
    var ref = useRef(null); useModal(props.open, props.onClose, ref);
    if (!props.open) return null;
    return h("div", null,
      h("div", { className: "ka-drawer-overlay", onMouseDown: props.onClose }),
      h("aside", { className: cx("ka-drawer", props.className), "data-open": "true", "data-side": props.side || "left", role: "dialog", "aria-modal": "true", "aria-label": props.title || "Menu", ref: ref },
        h("div", { className: "ka-drawer-head" }, h(Logo, { size: 20 }), h(Button, { variant: "ghost", onClick: props.onClose }, "Close")),
        h("div", { className: "ka-drawer-body" }, props.children)));
  }
  function SearchDialog(props) {
    var ref = useRef(null); useModal(props.open, props.onClose, ref);
    var q = useState(""); var a = useState(0);
    if (!props.open) return null;
    var hits = (props.results || []).filter(function (r) { return !q[0] || (r.title + r.page).toLowerCase().indexOf(q[0].toLowerCase()) >= 0; });
    return h("div", { className: "ka-overlay", onMouseDown: function (e) { if (e.target === e.currentTarget) props.onClose(); } },
      h("div", { className: "ka-searchdialog", role: "dialog", "aria-modal": "true", "aria-label": "Search", ref: ref },
        h("input", { className: "ka-input", type: "search", placeholder: "Search the docs", "aria-label": "Search the docs", value: q[0], onChange: function (e) { q[1](e.target.value); a[1](0); },
          onKeyDown: function (e) { if (e.key === "ArrowDown") { e.preventDefault(); a[1](Math.min(a[0] + 1, hits.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); a[1](Math.max(a[0] - 1, 0)); } } }),
        h("ul", { className: "ka-results", role: "listbox" }, hits.map(function (r, i) {
          return h("li", { key: i, role: "option", "aria-selected": i === a[0] }, h("a", { href: r.href }, h("div", { className: "r-page" }, r.page), h("div", { className: "r-title" }, r.title), r.text ? h("div", { className: "r-snip" }, r.text) : null));
        })),
        h("div", { className: "ka-searchfoot" }, h("span", null, h("span", { className: "ka-kbd" }, "↑"), " ", h("span", { className: "ka-kbd" }, "↓"), " to move"), h("span", null, h("span", { className: "ka-kbd" }, "Esc"), " to close"))));
  }
  function Toast(props) {
    var items = props.items || [];
    return h("div", { className: "ka-toasts", role: "region", "aria-label": "Notifications" }, items.map(function (t) {
      return h("div", { key: t.id, className: "ka-toast", "data-kind": t.kind || "neutral", role: t.kind === "danger" ? "alert" : "status" },
        h("span", { className: "ka-toast-text" }, t.text), h("button", { type: "button", onClick: function () { if (props.onDismiss) props.onDismiss(t.id); }, "aria-label": "Dismiss" }, "Close"));
    }));
  }
  function EmptyState(props) {
    return h("div", { className: cx("ka-empty", props.className) }, h("h3", { className: "ka-empty-title" }, props.title), props.text ? h("p", { className: "ka-empty-text" }, props.text) : null, props.action || null);
  }
  function Skeleton(props) { return h("span", { className: cx("ka-skeleton", props.className), "aria-hidden": "true", style: { width: props.width || "100%", height: props.height || 14 } }); }
  function Sidebar(props) {
    var groups = props.groups || [];
    var open = useState(function () { var o = {}; groups.forEach(function (g, i) { o[i] = g.open !== false; }); return o; });
    return h("nav", { className: cx("ka-sidebar", props.className), "aria-label": props.label || "Documentation" }, groups.map(function (g, i) {
      return h("div", { key: i },
        h("button", { type: "button", className: "ka-sidegroup-btn", "aria-expanded": !!open[0][i], onClick: function () { var o = Object.assign({}, open[0]); o[i] = !o[i]; open[1](o); } }, g.title),
        h("ul", { className: "ka-sidelist", hidden: !open[0][i] }, g.items.map(function (it, j) { return h("li", { key: j }, h("a", { href: it.href, "aria-current": it.href === props.current ? "page" : undefined }, it.label)); })));
    }));
  }
  function ProjectSwitcher(props) {
    var s = useState(false); var projects = props.projects || []; var cur = projects.find(function (p) { return p.id === props.current; }) || projects[0];
    return h("div", { className: cx("ka-switcher", props.className) },
      h("button", { type: "button", className: "ka-switcher-btn", "aria-haspopup": "listbox", "aria-expanded": s[0], onClick: function () { s[1](!s[0]); } }, h("span", null, cur ? cur.name : "No project"), h("span", { "aria-hidden": "true" }, "↕")),
      s[0] ? h("ul", { className: "ka-switcher-list", role: "listbox" }, projects.map(function (p) { return h("li", { key: p.id, role: "option", "aria-selected": p.id === props.current }, h("a", { href: p.href }, p.name)); })) : null);
  }
  function Table(props) {
    var cols = props.columns || [], rows = props.rows || [];
    return h("div", { className: cx("ka-table-wrap", props.className), role: "region", tabIndex: 0, "aria-label": props.label || "Table" },
      h("table", { className: "ka-table" }, h("thead", null, h("tr", null, cols.map(function (c) { return h("th", { key: c.key, scope: "col", className: c.num ? "num" : undefined }, c.label); }))),
        h("tbody", null, rows.map(function (r, i) { return h("tr", { key: i }, cols.map(function (c) { return h("td", { key: c.key, className: c.num ? "num" : undefined }, r[c.key]); })); }))));
  }
  function Stat(props) { return h("div", { className: cx("ka-stat", props.className) }, h("span", { className: "ka-label" }, props.label), h("span", { className: "ka-stat-value" }, props.value), props.hint ? h("span", { className: "ka-stat-hint" }, props.hint) : null); }
  function Marquee(props) {
    var items = props.items || [];
    function chips(hidden) { return items.map(function (t, i) { return h("span", { key: (hidden ? "b" : "a") + i, className: "ka-chip", "aria-hidden": hidden ? "true" : undefined }, t); }); }
    return h("div", { className: cx("ka-marquee", props.className), "data-reverse": props.reverse ? "true" : "false", role: "list", "aria-label": props.label }, h("div", { className: "ka-marquee-track" }, chips(false), chips(true)));
  }
  function MockupCard(props) {
    return h("div", { className: cx("ka-mock", props.className), "aria-hidden": props.decorative ? "true" : undefined },
      h("div", { className: "ka-mock-bar" }, h("i"), h("i"), h("i"), props.title ? h("span", null, props.title) : null),
      h("div", { className: "ka-mock-body" }, props.children));
  }

  var api = { AnnouncementBar: AnnouncementBar, VersionBadge: VersionBadge, Badge: Badge, Chip: Chip, Callout: Callout, Breadcrumbs: Breadcrumbs, PrevNext: PrevNext, Tabs: Tabs, Dialog: Dialog, Drawer: Drawer, SearchDialog: SearchDialog, Toast: Toast, EmptyState: EmptyState, Skeleton: Skeleton, Sidebar: Sidebar, ProjectSwitcher: ProjectSwitcher, Table: Table, Stat: Stat, Marquee: Marquee, MockupCard: MockupCard, Button: Button, TextField: TextField, Logo: Logo, SectionLabel: SectionLabel, FeatureGrid: FeatureGrid, SignInCard: SignInCard, CodePanel: CodePanel, TopBar: TopBar };
  window.KingsAuth = window.KingsAuth || {};
  Object.assign(window.KingsAuth, api);
})();
