// Reads docs/**/*.md, the single source, and turns each page into HTML with
// the same rules as the plain docs site (apps/docs): the same menu groups and
// numbering, heading anchors, code panels with a copy button, wide tables in
// their own scrolling box. Runs at build time only.
import { marked } from "marked";
import { highlight } from "./highlight.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { existsSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";

// The repository's docs/ folder: found by walking up from where the build runs
// (the app's own folder), so it works however the repository is checked out.
function findDocs(): string {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "docs", "llms.txt"))) return join(dir, "docs");
    if (dirname(dir) === dir) throw new Error("docs/ was not found above " + process.cwd());
  }
}
export const docsDir = findDocs();

// The order and grouping of the menu. A Markdown page not listed here is
// still built, and goes under "More", so nothing in docs/ is ever left out.
const groups: { name: string; pages: string[] }[] = [
  { name: "Get Started", pages: ["README.md", "installation.md", "setup.md", "basic-usage.md"] },
  { name: "Concepts", pages: ["users-and-sessions.md", "sign-in-methods.md", "wallets-explained.md", "permissions.md", "plans.md", "security-model.md"] },
  { name: "Authentication", pages: ["kingschat.md", "email-and-password.md", "email-codes-and-magic-links.md", "passkeys.md", "two-step-verification.md", "oauth-providers.md"] },
  { name: "Databases", pages: ["postgres.md", "prisma.md", "drizzle.md", "typeorm.md"] },
  { name: "Integrations", pages: ["nextjs.md", "express.md", "nestjs.md", "hono.md", "sveltekit.md", "nuxt.md", "astro.md", "node.md"] },
  { name: "Wallets", pages: ["wallets-quickstart.md", "wallet-networks.md", "wallets.md", "send-espees-and-tokens.md", "smart-wallets.md", "pay-network-fees.md", "spending-limits-and-session-keys.md", "recover-a-lost-device.md", "bundlers-and-paymasters.md", "wallet-troubleshooting.md"] },
  { name: "Enterprise", pages: ["saml.md", "scim.md", "oidc-provider.md", "log-drains.md", "security-watch.md", "privacy.md"] },
  { name: "Infrastructure", pages: ["dashboard.md", "projects-and-keys.md", "usage-and-plans.md", "wallet-service/README.md", "wallet-service/runbook.md", "hosting/wallet-service.md", "hosting/live-testnets.md"] },
  { name: "Guides", pages: ["protect-routes.md", "going-live.md", "troubleshooting.md"] },
  { name: "AI Resources", pages: ["llms.md", "coding-agents.md"] },
  { name: "Reference", pages: ["config.md", "routes.md", "errors.md", "cli.md", "start-up-checks.md", "glossary.md", "faq.md"] },
  {
    name: "Project reports",
    pages: [
      "packages.md", "STYLE.md", "phase-0/report.md", "phase-0/key-splitting.md", "phase-0/threat-model.md",
      "phase-1/report.md", "phase-2/report.md", "phase-2/audit-scope.md",
      "phase-3/report.md", "phase-3/audit-scope.md", "phase-4/report.md", "phase-4/audit-scope.md",
      "release/mvp-report.md", "release/wallets-report.md", "release/flaky-tests.md", "release/testnet-runs.md", "release/site-plan.md", "release/docs-review.md",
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

export type Heading = { depth: number; text: string; id: string };
export type Section = { heading: string; id: string; text: string };
export type Page = { src: string; url: string; title: string; group: string; markdown: string; headings: Heading[]; sections: Section[]; body: string; summary: string };

/** The address of a page under /docs: README.md is the folder's own page. */
export const urlOf = (src: string) => {
  const dir = posix.dirname(src);
  const stem = basename(src) === "README.md" ? (dir === "." ? "" : dir) : src.replace(/\.md$/, "");
  return stem ? `/docs/${stem}` : "/docs";
};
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
  return (known.has(target) ? urlOf(target) : target === "llms.txt" ? "/llms.txt" : "/docs/" + target) + (hash ? `#${hash}` : "");
}

const tabId = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Code blocks written one after another with tab="Name" become one tab group. */
function groupTabs(html: string): string {
  return html.replace(/(?:<div class="ka-code" data-tab="[^"]*">[\s\S]*?<\/pre><\/div>\n){2,}/g, (run) => {
    const blocks = [...run.matchAll(/<div class="ka-code" data-tab="([^"]*)">([\s\S]*?<\/pre><\/div>)\n/g)].map((m) => ({ label: m[1], html: `<div class="ka-code">${m[2]}` }));
    return `<div class="ka-tabs" data-tabgroup><div class="ka-tablist" role="tablist" aria-label="Choose one">${blocks
      .map((b, i) => `<button class="ka-tab" type="button" role="tab" data-tab="${tabId(b.label)}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${b.label}</button>`)
      .join("")}</div>${blocks.map((b, i) => `<div class="ka-tabpanel" role="tabpanel" data-tab="${tabId(b.label)}"${i === 0 ? "" : " hidden"}>${b.html}</div>`).join("")}</div>\n`;
  });
}

/** The list under "Next steps" becomes cards: - [Title](page): what it covers. */
function cardLinks(html: string): string {
  return html.replace(/(<h2 id="next-steps"[^>]*>[\s\S]*?<\/h2>\n)<ul>\n((?:<li><a href="[^"]+">[\s\S]*?<\/li>\n)+)<\/ul>/, (_, head: string, items: string) => {
    const cards = [...items.matchAll(/<li><a href="([^"]+)">([\s\S]*?)<\/a>([\s\S]*?)<\/li>/g)].map(
      (m) => `<a class="card-link" href="${m[1]}"><span class="card-title">${m[2]}</span><span class="card-text">${m[3].replace(/^\s*[:\u2013-]\s*/, "")}</span></a>`,
    );
    return `${head}<div class="cards">${cards.join("")}</div>`;
  });
}

function render(src: string): Page {
  const markdown = readFileSync(join(docsDir, src), "utf8");
  const slug = slugger();
  const headings: Heading[] = [];
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth, text: raw }) {
    const text = raw.replace(/`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_]/g, "").trim();
    const id = slug(text);
    headings.push({ depth, text, id });
    const inner = this.parser.parseInline(tokens);
    return depth === 1
      ? `<h1 id="${id}">${inner}</h1>\n`
      : `<h${depth} id="${id}"${depth === 2 && /^\d+[.)]\s/.test(text) ? ' class="numbered"' : ""}>${inner} <a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) => {
    const info = (lang ?? "").trim();
    const l = info.split(/\s/)[0];
    const tab = /tab="([^"]+)"/.exec(info)?.[1];
    if (l === "diagram") return `<div class="ka-code diagram"><pre><code>${escapeHTML(text)}</code></pre></div>\n`;
    return `<div class="ka-code"${tab ? ` data-tab="${escapeHTML(tab)}"` : ""}><div class="code-bar"><span class="ka-label">${escapeHTML(l || "text")}</span><button class="copy ka-btn ka-btn-secondary" type="button" hidden>Copy</button></div><pre><code${l ? ` class="language-${escapeHTML(l)}"` : ""}>${highlight(text, l)}</code></pre></div>\n`;
  };
  // > [!NOTE], [!TIP], [!WARNING], [!CAUTION], [!SUCCESS]: a callout. On GitHub they are quotes.
  renderer.blockquote = function ({ tokens }) {
    const html = this.parser.parse(tokens);
    const m = /^<p>\[!(NOTE|TIP|WARNING|CAUTION|SUCCESS)\]\s*(?:<br>)?\s*/i.exec(html);
    if (!m) return `<blockquote>\n${html}</blockquote>\n`;
    const kind = { note: "note", tip: "tip", warning: "warning", caution: "danger", success: "success" }[m[1].toLowerCase()]!;
    const title = { note: "Note", tip: "Tip", warning: "Warning", danger: "Danger", success: "Done" }[kind]!;
    const rest = ("<p>" + html.slice(m[0].length)).replace(/^<p><\/p>\s*/, "");
    return `<div class="ka-callout" data-kind="${kind}" role="${kind === "warning" || kind === "danger" ? "alert" : "note"}"><span class="ka-callout-title">${title}</span><div class="ka-callout-body">${rest}</div></div>\n`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const to = rewriteHref(href, src);
    const external = /^https?:/i.test(href);
    return `<a href="${escapeHTML(to)}"${title ? ` title="${escapeHTML(title)}"` : ""}${external ? ' rel="noopener"' : ""}>${this.parser.parseInline(tokens)}</a>`;
  };
  const body = groupTabs(cardLinks(marked.parse(markdown, { renderer, gfm: true, async: false }) as string))
    .replace(/<table>/g, '<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table>')
    .replace(/<\/table>/g, "</table></div>");
  const title = headings.find((h) => h.depth === 1)?.text ?? basename(src, ".md");

  // Sections for search: one per h2 or h3, plus the lead before the first.
  const sections: Section[] = [];
  let cur: Section = { heading: title, id: headings[0]?.id ?? "", text: "" };
  const hs = headings.filter((h) => h.depth >= 2 && h.depth <= 3);
  let hi = 0;
  let inFence = false;
  const flush = () => {
    cur.text = plain(cur.text);
    if (cur.text) sections.push(cur);
  };
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s/.exec(line);
    if (m && m[1].length >= 2 && m[1].length <= 3) {
      flush();
      const h = hs[hi++];
      cur = { heading: h.text, id: h.id, text: "" };
    } else cur.text += line + "\n";
  }
  flush();
  return { src, url: urlOf(src), title, group: "", markdown, headings, sections, body, summary: sections[0]?.text.slice(0, 160) ?? "KingsAuth documentation" };
}

const listed = new Set(groups.flatMap((g) => g.pages));
const more = allSources.filter((s) => !listed.has(s));
export const nav = [...groups, ...(more.length ? [{ name: "More", pages: more }] : [])]
  .map((g) => ({ name: g.name, pages: g.pages.filter((p) => known.has(p)) }))
  .filter((g) => g.pages.length);

export const pages = new Map(allSources.map((s) => [s, render(s)]));
for (const g of nav) for (const p of g.pages) pages.get(p)!.group = g.name;
export const pageByUrl = new Map([...pages.values()].map((p) => [p.url, p]));

/** Every page in menu order, for previous and next. */
export const ordered = nav.flatMap((g) => g.pages.map((p) => pages.get(p)!));
export const GITHUB = "https://github.com/spiritmoney/kingsauth";
