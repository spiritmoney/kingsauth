// Checks the built site: every link and file reference to this site must
// point at a file that exists, and every #anchor at an id on that page.
// Also checks the links inside llms.txt and the Markdown copies.
// Links to other sites are not fetched. Exit code 1 when anything is broken.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, process.env.DOCS_OUT ?? "dist");
if (!existsSync(dist)) {
  console.error(`No build found at ${dist}. Run: npm run build -w kingsauth-docs`);
  process.exit(2);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
}
const all = files(dist).map((f) => relative(dist, f).split("\\").join("/"));
const ids = new Map<string, Set<string>>();
const idsOf = (rel: string) => {
  let set = ids.get(rel);
  if (!set) {
    set = new Set([...readFileSync(join(dist, rel), "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    ids.set(rel, set);
  }
  return set;
};
// Heading ids for a Markdown page are the same as for its HTML page.
const mdAnchorTarget = (rel: string) => (posix.basename(rel) === "README.md" ? posix.join(posix.dirname(rel), "index.html") : rel.replace(/\.md$/, ".html"));

const problems: string[] = [];
let checked = 0;

function check(from: string, href: string) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return; // other sites
  checked++;
  const [pathPart, hash] = href.split("#");
  let target = from;
  if (pathPart) {
    if (pathPart.startsWith("/")) return problems.push(`${from}: "${href}" starts with "/", which breaks when the site is hosted in a folder`);
    target = posix.normalize(posix.join(posix.dirname(from), decodeURI(pathPart)));
    if (target.endsWith("/")) target += "index.html";
    if (!all.includes(target)) return problems.push(`${from}: "${href}" points at ${target}, which does not exist`);
  }
  if (hash) {
    const page = target.endsWith(".md") ? mdAnchorTarget(target) : target;
    if (page.endsWith(".html") && all.includes(page) && !idsOf(page).has(decodeURIComponent(hash))) {
      problems.push(`${from}: "${href}" points at #${hash}, which is not on ${page}`);
    }
  }
}

for (const rel of all) {
  if (rel === "404.html" || rel === "llms-full.txt") continue; // 404 is served from any path; llms-full.txt joins pages, so their relative links no longer apply
  const text = readFileSync(join(dist, rel), "utf8");
  if (rel.endsWith(".html")) {
    for (const m of text.matchAll(/\s(?:href|src)="([^"]*)"/g)) check(rel, m[1].replace(/&amp;/g, "&"));
  } else if (rel.endsWith(".md") || rel.endsWith(".txt")) {
    const body = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) check(rel, m[1]);
  }
}

if (problems.length) {
  console.error(`Broken links (${problems.length}):\n` + problems.map((p) => "  " + p).join("\n"));
  process.exit(1);
}
console.log(`docs: ${checked} links checked in ${all.length} files, none broken`);
