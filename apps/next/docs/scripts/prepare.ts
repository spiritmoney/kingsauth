// Writes what the site serves besides its pages, from docs/ (the single
// source): a Markdown copy of every page at the same path, llms.txt,
// llms-full.txt and the search index. Runs before `next build`.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { docsDir, nav, pages } from "../lib/content.ts";

const pub = resolve(process.cwd(), "public");
for (const page of pages.values()) {
  mkdirSync(dirname(join(pub, page.src)), { recursive: true });
  writeFileSync(join(pub, page.src), page.markdown); // the Markdown copy, same path
}
const index = [...pages.values()].flatMap((page) => page.sections.map((s) => ({ p: page.url, t: page.title, h: s.heading, id: s.id, x: s.text })));
rmSync(join(pub, "search-index.json"), { force: true });
writeFileSync(join(pub, "search-index.json"), JSON.stringify(index));

// llms.txt is the source file as it is; its links point at the Markdown
// copies, which sit at the same paths. llms-full.txt is every page in one file.
cpSync(join(docsDir, "llms.txt"), join(pub, "llms.txt"));
writeFileSync(
  join(pub, "llms-full.txt"),
  nav.flatMap((g) => g.pages).map((p) => `<!-- File: ${p} -->\n\n${pages.get(p)!.markdown.trim()}\n`).join("\n---\n\n"),
);
console.log(`docs: ${pages.size} pages, ${index.length} search sections prepared`);
