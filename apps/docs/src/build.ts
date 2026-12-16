// Builds the docs website from docs/*.md, the single source. Output is plain
// static files in dist/ with relative links, so any host (or a folder on a
// disk) can serve it. Each page also has a Markdown copy next to it, and
// there are llms.txt, llms-full.txt and a search index.
import { marked } from "marked";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore plain JavaScript shared with the dashboard
import { copyInto } from "../../../scripts/design-system.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const docsDir = resolve(root, "../../docs");
const out = resolve(root, process.env.DOCS_OUT ?? "dist");

// The order and grouping of the menu. Any Markdown page not listed here is
// still built, and goes under "More", so nothing in docs/ is ever left out.
const groups: { name: string; pages: string[] }[] = [
  { name: "Start here", pages: ["README.md", "setup.md"] },
  { name: "Reference", pages: ["config.md", "routes.md", "errors.md", "permissions.md", "cli.md", "start-up-checks.md"] },
  { name: "Guides", pages: ["kingschat.md", "wallets-quickstart.md", "wallet-networks.md", "wallets.md", "bundlers-and-paymasters.md", "wallet-troubleshooting.md", "packages.md"] },
  { name: "Hosted wallet service", pages: ["wallet-service/README.md", "wallet-service/runbook.md", "hosting/wallet-service.md", "hosting/live-testnets.md"] },
  {
    name: "Reports",
    pages: [
      "phase-0/report.md", "phase-0/key-splitting.md", "phase-0/threat-model.md",
      "phase-1/report.md", "phase-2/report.md", "phase-2/audit-scope.md",
      "phase-3/report.md", "phase-3/audit-scope.md", "phase-4/report.md", "phase-4/audit-scope.md", "release/mvp-report.md", "release/wallets-report.md", "release/flaky-tests.md", "release/testnet-runs.md",
    ],
  },
];

function walk(dir: string, base = ""): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) found.push(...walk(full, rel));
    else if (name.endsWith(".md")) found.push(rel);
  }
  return found;
}

type Heading = { depth: number; text: string; id: string };
type Section = { heading: string; id: string; text: string };
type Page = { src: string; html: string; title: string; markdown: string; headings: Heading[]; sections: Section[]; body: string };

const htmlPathOf = (src: string) => (basename(src) === "README.md" ? posix.join(posix.dirname(src), "index.html") : src.replace(/\.md$/, ".html"));
const escapeHTML = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// GitHub's way of making a heading id, so anchors in the Markdown copy and
// the web page agree.
function slugger() {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };
}

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```.*$/gm, ""))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const allSources = walk(docsDir);
const known = new Set(allSources);

function rewriteHref(href: string, from: string): string {
  if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) return href;
  const [pathPart, hash] = href.split("#");
  if (!pathPart) return href;
  const target = posix.normalize(posix.join(posix.dirname(from), pathPart));
  let dest = target;
  if (known.has(target)) dest = htmlPathOf(target);
  const rel = posix.relative(posix.dirname(htmlPathOf(from)), dest) || basename(dest);
  return rel + (hash ? `#${hash}` : "");
}

function render(src: string): Page {
  const markdown = readFileSync(join(docsDir, src), "utf8");
  const slug = slugger();
  const headings: Heading[] = [];
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth, text: src }) {
    const text = src.replace(/`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_]/g, "").trim();
    const id = slug(text);
    headings.push({ depth, text, id });
    const inner = this.parser.parseInline(tokens);
    return depth === 1 ? `<h1 id="${id}">${inner}</h1>\n` : `<h${depth} id="${id}"${depth === 2 && /^\d+[.)]\s/.test(text) ? ' class="numbered"' : ""}>${inner} <a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) => {
    const l = (lang ?? "").split(/\s/)[0];
    return `<div class="ka-code"><div class="code-bar"><span class="ka-label">${escapeHTML(l || "text")}</span><button class="copy ka-btn ka-btn-secondary" type="button" hidden>Copy</button></div><pre><code${l ? ` class="language-${escapeHTML(l)}"` : ""}>${escapeHTML(text)}</code></pre></div>\n`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const to = rewriteHref(href, src);
    const external = /^https?:/i.test(href);
    return `<a href="${escapeHTML(to)}"${title ? ` title="${escapeHTML(title)}"` : ""}${external ? ' rel="noopener"' : ""}>${this.parser.parseInline(tokens)}</a>`;
  };
  const body = (marked.parse(markdown, { renderer, gfm: true, async: false }) as string)
    .replace(/<table>/g, '<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table>')
    .replace(/<\/table>/g, "</table></div>");
  const title = headings.find((h) => h.depth === 1)?.text ?? basename(src, ".md");

  // Sections for search: one per h2 or h3, plus the lead before the first.
  const sections: Section[] = [];
  const lines = markdown.split("\n");
  let cur: Section = { heading: title, id: headings[0]?.id ?? "", text: "" };
  const hs = headings.filter((h) => h.depth >= 2 && h.depth <= 3);
  let hi = 0;
  let inFence = false;
  const flush = () => {
    cur.text = plain(cur.text);
    if (cur.text) sections.push(cur);
  };
  for (const line of lines) {
    if (line.startsWith("```")) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s/.exec(line);
    if (m && m[1].length >= 2 && m[1].length <= 3) {
      flush();
      const h = hs[hi++];
      cur = { heading: h.text, id: h.id, text: "" };
    } else cur.text += line + "\n";
  }
  flush();
  return { src, html: htmlPathOf(src), title, markdown, headings, sections, body };
}

const listed = new Set(groups.flatMap((g) => g.pages));
const more = allSources.filter((s) => !listed.has(s));
const nav = [...groups, ...(more.length ? [{ name: "More", pages: more }] : [])]
  .map((g) => ({ name: g.name, pages: g.pages.filter((p) => known.has(p)) }))
  .filter((g) => g.pages.length);
const pages = new Map(allSources.map((s) => [s, render(s)]));

const MARK = '<svg viewBox="0 0 76 84" width="18" height="20" fill="currentColor" aria-hidden="true"><rect x="0" y="0" width="24" height="40"/><rect x="0" y="44" width="24" height="40"/><rect x="28" y="16" width="24" height="24"/><rect x="52" y="0" width="24" height="24"/><rect x="28" y="44" width="24" height="24"/><rect x="52" y="60" width="24" height="24"/></svg>';
const two = (n: number) => String(n).padStart(2, "0");

// The home page opens with the tagline and the system's feature grid.
const features = [
  ["Sign-in", "Email, passkeys, KingsChat and company sign-in."],
  ["Permissions", "Organizations, roles and API keys you define."],
  ["Sessions", "Every device listed, with step-up and revoke."],
  ["Wallets", "Split-key wallets that facilitate Espees transactions."],
];
const hero = `<p class="display">Authentication for the kingdom.</p>
<div class="ka-features" role="list">${features.map(([t, d], i) => `<div class="ka-cell" role="listitem"><span class="ka-cell-num">${two(i + 1)}</span><span class="ka-cell-title">${t}</span><span class="ka-cell-text">${d}</span></div>`).join("")}</div>
`;

function shell(page: Page): string {
  const toRoot = posix.relative(posix.dirname(page.html), ".") || ".";
  const rel = (p: string) => posix.join(toRoot, p);
  const menu = nav
    .map(
      (g, gi) =>
        `<div class="nav-group"><h2 class="ka-label">${two(gi + 1)} / ${escapeHTML(g.name)}</h2><ul>${g.pages
          .map((p) => {
            const pg = pages.get(p)!;
            const current = p === page.src;
            return `<li><a href="${rel(pg.html)}"${current ? ' aria-current="page"' : ""}>${escapeHTML(pg.title)}</a></li>`;
          })
          .join("")}</ul></div>`,
    )
    .join("");
  const toc = page.headings.filter((h) => h.depth === 2);
  const tocHTML = toc.length > 2 ? `<nav class="toc" aria-label="On this page"><h2 class="ka-label">On this page</h2><ul>${toc.map((h) => `<li><a href="#${h.id}">${escapeHTML(h.text)}</a></li>`).join("")}</ul></nav>` : "";
  const mdName = basename(page.src);
  const home = page.src === "README.md";
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHTML(page.title)} | KingsAuth docs</title>
<meta name="description" content="${escapeHTML(page.sections[0]?.text.slice(0, 160) ?? "KingsAuth documentation")}">
<link rel="icon" type="image/svg+xml" href="${rel("assets/ds/logos/kingsauth-mark-white.svg")}" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/svg+xml" href="${rel("assets/ds/logos/kingsauth-mark-black.svg")}" media="(prefers-color-scheme: light)">
<link rel="stylesheet" href="${rel("assets/ds/tokens.css")}">
<link rel="stylesheet" href="${rel("assets/ds/components.css")}">
<link rel="stylesheet" href="${rel("assets/docs.css")}">
<link rel="preload" href="${rel("assets/ds/fonts/Inter-Latin.woff2")}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${rel("assets/ds/fonts/JetBrainsMono-Latin.woff2")}" as="font" type="font/woff2" crossorigin>
<link rel="alternate" type="text/markdown" href="${mdName}">
<script src="${rel("assets/theme.js")}"></script>
<noscript><style>.nav{display:block !important}.menu-button,.search,#theme{display:none}</style></noscript>
</head>
<body data-root="${toRoot}">
<a class="skip" href="#content">Skip to the page</a>
<header class="ka-topbar">
  <a class="ka-logo" href="${rel("index.html")}" aria-label="kingsauth docs, start">${MARK}<span class="ka-logo-word">kingsauth</span></a>
  <div class="search" role="search">
    <label class="ka-label visually-hidden" for="q">Search the docs</label>
    <input id="q" class="ka-input" type="search" placeholder="Search the docs   (press /)" autocomplete="off" aria-controls="results" aria-expanded="false">
    <ul id="results" class="results" role="listbox" hidden></ul>
  </div>
  <nav aria-label="Site">
    <button class="menu-button navlink" type="button" aria-expanded="false" aria-controls="nav">menu</button>
    <a href="${rel("index.html")}"${home ? ' aria-current="page"' : ""}>docs</a>
    <a href="${rel("llms.txt")}">llms.txt</a>
    <button type="button" class="navlink" id="theme" aria-label="Switch to the light theme">light</button>
  </nav>
</header>
<div class="layout">
  <nav class="nav" id="nav" aria-label="Documentation">${menu}</nav>
  <main id="content" tabindex="-1">
    ${home ? hero : ""}<article>
${page.body}
    </article>
    <footer class="page-foot">
      <a href="${mdName}">View this page as Markdown</a>
      <span aria-hidden="true">/</span>
      <a href="${rel("llms.txt")}">llms.txt</a>
    </footer>
  </main>
  ${tocHTML}
</div>
<script src="${rel("assets/docs.js")}" defer></script>
</body>
</html>
`;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets"), { recursive: true });

const index: { p: string; t: string; h: string; id: string; x: string }[] = [];
for (const page of pages.values()) {
  mkdirSync(dirname(join(out, page.html)), { recursive: true });
  writeFileSync(join(out, page.html), shell(page));
  writeFileSync(join(out, page.src), page.markdown); // the Markdown copy, same path
  for (const s of page.sections) index.push({ p: page.html, t: page.title, h: s.heading, id: s.id, x: s.text });
}
writeFileSync(join(out, "assets", "search-index.json"), JSON.stringify(index));

// llms.txt is the source file as it is; its links point at the Markdown
// copies, which sit at the same paths. llms-full.txt is every page in one file.
cpSync(join(docsDir, "llms.txt"), join(out, "llms.txt"));
const order = nav.flatMap((g) => g.pages);
writeFileSync(
  join(out, "llms-full.txt"),
  order.map((p) => `<!-- File: ${p} -->\n\n${pages.get(p)!.markdown.trim()}\n`).join("\n---\n\n"),
);

// Assets: the design system is copied from design-system/ (never edited here), then our own css and js.
copyInto(join(out, "assets", "ds"));
cpSync(join(root, "assets", "docs.css"), join(out, "assets", "docs.css"));
cpSync(join(root, "assets", "docs.js"), join(out, "assets", "docs.js"));
cpSync(join(root, "assets", "theme.js"), join(out, "assets", "theme.js"));
writeFileSync(
  join(out, "404.html"),
  `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found | KingsAuth docs</title><link rel="stylesheet" href="/assets/ds/tokens.css"><link rel="stylesheet" href="/assets/ds/components.css"><link rel="stylesheet" href="/assets/docs.css"></head><body><main class="notfound"><h1>That page is not here</h1><p>Try the <a href="/index.html">start of the docs</a>.</p></main></body></html>\n`,
);
console.log(`docs: ${pages.size} pages, ${index.length} search sections, written to ${relative(process.cwd(), out) || "."}`);
