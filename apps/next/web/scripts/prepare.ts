// Writes what the site serves besides its pages, from docs/ (the single
// source): a Markdown copy of every page at the same path, llms.txt,
// llms-full.txt and the search index. Runs before `next build`.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { docsDir, nav, pages } from "../lib/content.ts";

const pub = resolve(process.cwd(), "public");
const md = join(pub, "docs");
rmSync(md, { recursive: true, force: true });
for (const page of pages.values()) {
  mkdirSync(dirname(join(md, page.src)), { recursive: true });
  writeFileSync(join(md, page.src), page.markdown); // the Markdown copy, same path
}
const index = [...pages.values()].flatMap((page) => page.sections.map((s) => ({ p: page.url, t: page.title, h: s.heading, id: s.id, x: s.text })));
writeFileSync(join(md, "search-index.json"), JSON.stringify(index));

// llms.txt is the source file; its relative links to pages are pointed at the
// Markdown copies under /docs.  llms-full.txt is every page in one file.
// The Markdown copies link to llms.txt as a neighbour, so it is under /docs too, as written.
writeFileSync(join(md, "llms.txt"), readFileSync(join(docsDir, "llms.txt"), "utf8"));
writeFileSync(join(pub, "llms.txt"), readFileSync(join(docsDir, "llms.txt"), "utf8").replace(/\]\((?![a-z][a-z0-9+.-]*:|#|\/)([^)\s]+)\)/gi, "](docs/$1)"));
writeFileSync(
  join(pub, "llms-full.txt"),
  nav.flatMap((g) => g.pages).map((p) => `<!-- File: ${p} -->\n\n${pages.get(p)!.markdown.trim()}\n`).join("\n---\n\n"),
);
console.log(`docs: ${pages.size} pages, ${index.length} search sections prepared`);
