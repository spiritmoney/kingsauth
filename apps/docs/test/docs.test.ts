import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docs = resolve(root, "../../docs");
const dist = mkdtempSync(join(tmpdir(), "docs-dist-"));
const run = (script: string, out = dist) => execFileSync("node", [join(root, "src", script)], { env: { ...process.env, DOCS_OUT: out }, encoding: "utf8" });
run("build.ts");

const sources: string[] = [];
(function walk(dir: string, base = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name), `${base}${e.name}/`);
    else if (e.name.endsWith(".md")) sources.push(base + e.name);
  }
})(docs);

test("every Markdown page in docs/ has a web page and an identical Markdown copy", () => {
  assert.ok(sources.length >= 20);
  for (const s of sources) {
    const html = s.endsWith("README.md") ? s.replace(/README\.md$/, "index.html") : s.replace(/\.md$/, ".html");
    assert.ok(existsSync(join(dist, html)), `${html} missing`);
    assert.equal(readFileSync(join(dist, s), "utf8"), readFileSync(join(docs, s), "utf8"), `${s} copy differs`);
  }
});

test("llms.txt is the source file, and llms-full.txt holds every page", () => {
  assert.equal(readFileSync(join(dist, "llms.txt"), "utf8"), readFileSync(join(docs, "llms.txt"), "utf8"));
  const full = readFileSync(join(dist, "llms-full.txt"), "utf8");
  for (const s of sources) assert.ok(full.includes(`<!-- File: ${s} -->`), `${s} not in llms-full.txt`);
});

test("pages have what a reader needs: landmarks, a skip link, copy buttons, heading ids, no inline script", () => {
  const html = readFileSync(join(dist, "setup.html"), "utf8");
  assert.match(html, /<html lang="en"/);
  assert.match(html, /class="skip"/);
  assert.match(html, /<main id="content"/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /class="copy ka-btn ka-btn-secondary"/);
  assert.match(html, /<h2 id="[a-z0-9-]+">/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/, "no inline scripts");
  // The tables scroll inside their own box on a phone.
  assert.match(readFileSync(join(dist, "routes.html"), "utf8"), /class="table-wrap"/);
});

test("code is shown as written, not as markup", () => {
  const html = readFileSync(join(dist, "setup.html"), "utf8");
  assert.doesNotMatch(html, /<code[^>]*>[^<]*<script/);
});

test("the search index has one entry per section with a working target", () => {
  const index = JSON.parse(readFileSync(join(dist, "assets", "search-index.json"), "utf8"));
  assert.ok(index.length > 200);
  const sample = index.find((e: { h: string }) => /passkey/i.test(e.h));
  assert.ok(sample && existsSync(join(dist, sample.p)));
});

test("the design system is copied in from design-system/ and nothing else is there", async () => {
  // @ts-ignore plain JavaScript shared with the dashboard
  const { problems } = await import("../../../scripts/design-system.mjs");
  assert.deepEqual(problems(join(dist, "assets", "ds")), []);
  const css = readFileSync(join(dist, "assets", "ds", "tokens.css"), "utf8");
  for (const m of css.matchAll(/url\("([^"]+)"\)/g)) assert.ok(existsSync(join(dist, "assets", "ds", m[1])), m[1]);
  // The site's own css holds no colour of its own: only the system's variables, and no shadows or gradients.
  const own = readFileSync(join(dist, "assets", "docs.css"), "utf8");
  assert.doesNotMatch(own, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl|box-shadow|gradient/, "docs.css uses tokens only");
  assert.doesNotMatch(own, /border-radius:\s+(?!var\(--radius-none\)|0)/, "square corners only");
});

test("the home page opens with the tagline and the feature grid; code uses the code panel", () => {
  const home = readFileSync(join(dist, "index.html"), "utf8");
  assert.match(home, /Authentication for the kingdom\./);
  assert.equal((home.match(/class="ka-cell"/g) ?? []).length, 4);
  assert.match(readFileSync(join(dist, "setup.html"), "utf8"), /class="ka-code"/);
  assert.match(home, /<html lang="en" data-theme="dark">/);
  assert.match(home, /kingsauth<\/span>/, "the lowercase wordmark");
});

test("the link check passes on the real site and fails on a broken link or anchor", () => {
  assert.match(run("check-links.ts"), /none broken/);
  const bad = mkdtempSync(join(tmpdir(), "docs-bad-"));
  cpSync(dist, bad, { recursive: true });
  const page = join(bad, "setup.html");
  writeFileSync(page, readFileSync(page, "utf8").replace("</article>", '<a href="nowhere.html">x</a><a href="config.html#no-such-section">y</a><a href="/abs.html">z</a></article>'));
  let message = "";
  try {
    run("check-links.ts", bad);
    assert.fail("should have failed");
  } catch (e) {
    message = String((e as { stderr?: string }).stderr ?? e);
  }
  assert.match(message, /nowhere\.html.*does not exist/);
  assert.match(message, /no-such-section/);
  assert.match(message, /starts with "\/"/);
  rmSync(bad, { recursive: true });
});

test("no writing-rule slips reach the site: no em dashes in the pages", () => {
  for (const s of sources) assert.ok(!readFileSync(join(docs, s), "utf8").includes("—"), `${s} has an em dash`);
});
