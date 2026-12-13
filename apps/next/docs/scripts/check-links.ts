// Checks the built site (out/): every link and file reference to this site
// must point at a file that exists, and every #anchor at an id on that page.
// Also checks the links inside llms.txt and the Markdown copies.
// Links to other sites are not fetched. Exit code 1 when anything is broken.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";

const dist = resolve(process.cwd(), process.env.DOCS_OUT ?? "out");
if (!existsSync(dist)) {
  console.error(`No build found at ${dist}. Run: npm run build -w kingsauth-next-docs`);
  process.exit(2);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
}
const all = new Set(files(dist).map((f) => relative(dist, f).split("\\").join("/")));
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
const pageOfMarkdown = (rel: string) => (posix.basename(rel) === "README.md" ? posix.join(posix.dirname(rel), "index.html") : rel.replace(/\.md$/, "/index.html"));

const problems: string[] = [];
let checked = 0;

function check(from: string, href: string) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return; // other sites
  checked++;
  const [pathPart, hash] = href.split("#");
  let target = from;
  if (pathPart) {
    // Pages are served from the site's root; a leading "/" is that root.
    target = pathPart.startsWith("/") ? posix.normalize(decodeURI(pathPart).slice(1)) : posix.normalize(posix.join(posix.dirname(from), decodeURI(pathPart)));
    if (target === "" || target === ".") target = "index.html";
    if (target.endsWith("/")) target += "index.html";
    if (!all.has(target) && all.has(posix.join(target, "index.html"))) target = posix.join(target, "index.html");
    if (!all.has(target)) return problems.push(`${from}: "${href}" points at ${target}, which does not exist`);
  }
  if (hash) {
    const page = target.endsWith(".md") ? pageOfMarkdown(target) : target;
    if (page.endsWith(".html") && all.has(page) && !idsOf(page).has(decodeURIComponent(hash))) {
      problems.push(`${from}: "${href}" points at #${hash}, which is not on ${page}`);
    }
  }
}

for (const rel of all) {
  if (rel === "404.html" || rel === "llms-full.txt" || rel.startsWith("_next/")) continue; // 404 is served from any path; llms-full.txt joins pages, so their relative links no longer apply
  const text = readFileSync(join(dist, rel), "utf8");
  if (rel.endsWith(".html")) {
    for (const m of text.matchAll(/\s(?:href|src)="([^"]*)"/g)) check(rel, m[1].replace(/&amp;/g, "&"));
  } else if (rel.endsWith(".md") || rel === "llms.txt") {
    const body = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) check(rel, m[1]);
  }
}

if (problems.length) {
  console.error(`Broken links (${problems.length}):\n` + problems.map((p) => "  " + p).join("\n"));
  process.exit(1);
}
console.log(`docs: ${checked} links checked in ${all.size} files, none broken`);
