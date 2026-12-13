// What the build wrote: every page, its Markdown copy, llms files, the search
// index, the design system copy and the link check. Run `npm run build` first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
// @ts-ignore plain JavaScript shared with the other apps
import { problems } from "../../../../scripts/design-system.mjs";

const root = resolve(import.meta.dirname, "..");
const docs = resolve(root, "../../../docs");
const out = join(root, "out");
assert.ok(existsSync(join(out, "index.html")), "Build the site first: npm run build -w kingsauth-next-docs");
const checkLinks = (dir = out) => execFileSync("node", [join(root, "scripts", "check-links.ts")], { cwd: root, env: { ...process.env, DOCS_OUT: dir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const sources: string[] = [];
(function walk(dir: string, base = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name), `${base}${e.name}/`);
    else if (e.name.endsWith(".md")) sources.push(base + e.name);
  }
})(docs);
const pageOf = (s: string) => (s === "README.md" ? "index.html" : s.endsWith("/README.md") ? s.replace(/README\.md$/, "index.html") : s.replace(/\.md$/, "/index.html"));

test("every Markdown page in docs/ has a web page and an identical Markdown copy", () => {
  assert.ok(sources.length >= 20);
  for (const s of sources) {
    assert.ok(existsSync(join(out, pageOf(s))), `${pageOf(s)} missing`);
    assert.equal(readFileSync(join(out, s), "utf8"), readFileSync(join(docs, s), "utf8"), `${s} copy differs`);
  }
});

test("llms.txt is the source file, and llms-full.txt holds every page", () => {
  assert.equal(readFileSync(join(out, "llms.txt"), "utf8"), readFileSync(join(docs, "llms.txt"), "utf8"));
  const full = readFileSync(join(out, "llms-full.txt"), "utf8");
  for (const s of sources) assert.ok(full.includes(`<!-- File: ${s} -->`), `${s} not in llms-full.txt`);
});

test("pages have what a reader needs: landmarks, a skip link, copy buttons, heading ids", () => {
  const html = readFileSync(join(out, "setup/index.html"), "utf8");
  assert.match(html, /<html lang="en"/);
  assert.match(html, /class="skip"/);
  assert.match(html, /<main id="content"/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /class="copy ka-btn ka-btn-secondary"/);
  assert.match(html, /<h2 id="[a-z0-9-]+"/);
  assert.match(readFileSync(join(out, "routes/index.html"), "utf8"), /class="table-wrap"/);
  // The saved theme is applied from the head, before the body paints.
  assert.ok(html.indexOf('localStorage.getItem("ka-theme")') > 0 && html.indexOf('localStorage.getItem("ka-theme")') < html.indexOf("<body"), "the theme script runs from the head");
});

test("code is shown as written, not as markup", () => {
  assert.doesNotMatch(readFileSync(join(out, "setup/index.html"), "utf8"), /<code[^>]*>[^<]*<script/);
});

test("the search index has one entry per section with a working target", () => {
  const index = JSON.parse(readFileSync(join(out, "search-index.json"), "utf8"));
  assert.ok(index.length > 200);
  const sample = index.find((e: { h: string }) => /passkey/i.test(e.h));
  assert.ok(sample && existsSync(join(out, sample.p.slice(1), "index.html")));
});

test("the design system is copied in from design-system/ and nothing else is there", () => {
  assert.deepEqual(problems(join(root, "public/ds")), []);
  assert.deepEqual(problems(join(out, "ds")), []);
  const css = readFileSync(join(out, "ds/tokens.css"), "utf8");
  for (const m of css.matchAll(/url\("([^"]+)"\)/g)) assert.ok(existsSync(join(out, "ds", m[1])), m[1]);
  // The site's own css holds no colour of its own: only the system's variables, and no shadows or gradients.
  const own = readFileSync(join(root, "app/globals.css"), "utf8");
  assert.doesNotMatch(own, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl|box-shadow|gradient/, "globals.css uses tokens only");
  assert.doesNotMatch(own, /border-radius:\s+(?!var\(--radius-none\)|0)/, "square corners only");
});

test("the home page opens with the tagline and the feature grid; code uses the code panel", () => {
  const home = readFileSync(join(out, "index.html"), "utf8");
  assert.match(home, /Authentication for the kingdom\./);
  assert.equal((home.match(/class="ka-cell"/g) ?? []).length, 4);
  assert.match(readFileSync(join(out, "setup/index.html"), "utf8"), /class="ka-code"/);
  assert.match(home, /<html lang="en" data-theme="dark"/);
  assert.match(home, /kingsauth<\/span>/, "the lowercase wordmark");
});

test("the link check passes on the real site and fails on a broken link or anchor", () => {
  assert.match(checkLinks(), /none broken/);
  const bad = mkdtempSync(join(tmpdir(), "next-docs-bad-"));
  cpSync(out, bad, { recursive: true });
  const page = join(bad, "setup/index.html");
  writeFileSync(page, readFileSync(page, "utf8").replace("</article>", '<a href="/nowhere/">x</a><a href="/config/#no-such-section">y</a></article>'));
  let message = "";
  try {
    checkLinks(bad);
    assert.fail("should have failed");
  } catch (e) {
    message = String((e as { stderr?: string }).stderr ?? e);
  }
  assert.match(message, /nowhere.*does not exist/);
  assert.match(message, /no-such-section/);
  rmSync(bad, { recursive: true });
});

test("no writing-rule slips reach the site: no em dashes in the pages", () => {
  for (const s of sources) assert.ok(!readFileSync(join(docs, s), "utf8").includes("—"), `${s} has an em dash`);
});
