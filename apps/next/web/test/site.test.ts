// The whole site, as it is served (run `npm run build` first): every docs page,
// its Markdown copy, the llms files, the search index, redirects from the old
// addresses, the design system copy, and a link check over every page.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { checkSite } from "../scripts/check-links.ts";
import { startDashboard, type Running } from "./helpers.ts";
// @ts-ignore plain JavaScript shared with the other apps
import { problems } from "../../../../scripts/design-system.mjs";

const root = resolve(import.meta.dirname, "..");
const docs = resolve(root, "../../../docs");
assert.ok(existsSync(join(root, ".next/server/app/index.html")), "Build the site first: npm run build -w kingsauth-next-web");

let app: Running;
before(async () => { app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" }); });
after(async () => { await app?.stop(); });

const sources: string[] = [];
(function walk(dir: string, base = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name), `${base}${e.name}/`);
    else if (e.name.endsWith(".md")) sources.push(base + e.name);
  }
})(docs);
const pageOf = (s: string) => (s === "README.md" ? "/docs" : s.endsWith("/README.md") ? "/docs/" + s.replace(/\/README\.md$/, "") : "/docs/" + s.replace(/\.md$/, ""));
const text = async (path: string) => (await fetch(app.baseURL + path)).text();

test("every Markdown page in docs/ has a web page and an identical Markdown copy", async () => {
  assert.ok(sources.length >= 20);
  for (const s of sources) {
    assert.equal((await fetch(app.baseURL + pageOf(s))).status, 200, `${pageOf(s)} missing`);
    assert.equal(await text("/docs/" + s), readFileSync(join(docs, s), "utf8"), `${s} copy differs`);
  }
});

test("the landing page, the docs and the dashboard are different things: the first two are files", async () => {
  const landing = await fetch(app.baseURL + "/");
  assert.match(landing.headers.get("x-nextjs-cache") ?? landing.headers.get("cache-control") ?? "", /HIT|s-maxage|public/i, "the landing page is served as a built file");
  const setup = await fetch(app.baseURL + "/docs/setup");
  assert.match(setup.headers.get("x-nextjs-cache") ?? setup.headers.get("cache-control") ?? "", /HIT|s-maxage|public/i);
  assert.match((await fetch(app.baseURL + "/dashboard")).headers.get("cache-control") ?? "", /no-store|private|no-cache/);
});

test("llms.txt points at the Markdown copies, and llms-full.txt holds every page", async () => {
  const llms = await text("/llms.txt");
  assert.match(llms, /^# KingsAuth/);
  assert.match(llms, /\]\(docs\/setup\.md\)/);
  assert.equal(await text("/docs/llms.txt"), readFileSync(join(docs, "llms.txt"), "utf8"), "the neighbour copy is the source as written");
  const full = await text("/llms-full.txt");
  for (const s of sources) assert.ok(full.includes(`<!-- File: ${s} -->`), `${s} not in llms-full.txt`);
});

test("pages have what a reader needs: landmarks, a skip link, copy buttons, heading ids", async () => {
  const html = await text("/docs/setup");
  assert.match(html, /<html lang="en"/);
  assert.match(html, /class="skip" href="#content"/);
  assert.match(html, /<main id="content"/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /class="copy ka-btn ka-btn-secondary"/);
  assert.match(html, /<h2 id="[a-z0-9-]+"/);
  assert.match(await text("/docs/routes"), /class="table-wrap"/);
  // The saved theme is applied from the head, before the body paints, on every page.
  for (const path of ["/", "/docs/setup", "/dashboard"]) {
    const h = await text(path);
    assert.ok(h.indexOf('localStorage.getItem("ka-theme")') > 0 && h.indexOf('localStorage.getItem("ka-theme")') < h.indexOf("<body"), `${path}: the theme script runs from the head`);
  }
});

test("code is shown as written, not as markup", async () => {
  assert.doesNotMatch(await text("/docs/setup"), /<code[^>]*>[^<]*<script/);
});

test("the search index has one entry per section with a working target", async () => {
  const index = JSON.parse(await text("/docs/search-index.json"));
  assert.ok(index.length > 200);
  const sample = index.find((e: { h: string }) => /passkey/i.test(e.h));
  assert.ok(sample && sample.p.startsWith("/docs") && (await fetch(app.baseURL + sample.p)).status === 200);
});

test("the old addresses of the docs and the dashboard's pages still arrive", async () => {
  const to = async (from: string) => { const r = await fetch(app.baseURL + from, { redirect: "follow" }); return `${r.status} ${new URL(r.url).pathname}`; };
  assert.equal(await to("/setup/"), "200 /docs/setup");
  assert.equal(await to("/setup"), "200 /docs/setup");
  assert.equal(await to("/setup.html"), "200 /docs/setup");
  assert.equal(await to("/setup.md"), "200 /docs/setup.md");
  assert.equal(await to("/wallet-service/runbook/"), "200 /docs/wallet-service/runbook");
  assert.equal(await to("/wallet-service/"), "200 /docs/wallet-service");
  assert.equal(await to("/projects/prj0a1"), "200 /dashboard/projects/prj0a1");
  assert.equal(await to("/accept-invitation?token=x"), "200 /dashboard/accept-invitation");
  assert.equal(await to("/search-index.json"), "200 /docs/search-index.json");
  assert.equal((await fetch(app.baseURL + "/no-such-page")).status, 404);
});

test("the design system is copied in from design-system/ and nothing else is there", async () => {
  assert.deepEqual(problems(join(root, "public/ds")), []);
  const css = await text("/ds/tokens.css");
  for (const m of css.matchAll(/url\("([^"]+)"\)/g)) assert.equal((await fetch(`${app.baseURL}/ds/${m[1].replace(/^\.\//, "")}`)).status, 200, m[1]);
  // The site's own css holds no colour of its own: only the system's variables, no shadows or gradients, square corners.
  for (const file of ["globals.css", "landing.css", "docs.css", "dashboard.css"]) {
    const own = readFileSync(join(root, "app", file), "utf8");
    assert.doesNotMatch(own, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl|box-shadow|gradient/, `${file} uses tokens only`);
    assert.doesNotMatch(own, /border-radius:\s+(?!var\(--radius-none\)|0)/, `${file}: square corners only`);
  }
});

test("the landing page says what KingsAuth is, in the order the owner asked for", async () => {
  const home = await text("/");
  assert.match(home, /<html lang="en" data-theme="dark"/);
  assert.match(home, /KingsAuth MVP is here\./);
  assert.match(home, /Authentication for the kingdom\./);
  assert.match(home, /Add sign-in, user accounts and teams to your app in minutes, and give each person a digital wallet if you want to\. Built first for Loveworld Kingdom developers, open to everyone\./);
  assert.match(home, /npx kingsauth init/);
  const order = ["Authentication for the kingdom.", "Everything sign-in needs", "One file. Any framework.", "Works with what you already use", "with no seed phrase to lose", "A hosted dashboard", "For organizations", "Security, in plain words", ">Plans<", "Questions people ask", "Add sign-in and wallets to your app today"];
  let at = 0;
  for (const h of order) { const i = home.indexOf(h, at); assert.ok(i >= at, `${h} comes in order`); at = i; }
  assert.equal((home.match(/class="feature"/g) ?? []).length, 9, "nine feature cards");
  assert.equal((home.match(/<details>/g) ?? []).length, 8, "eight questions");
  assert.match(home, /\$29/);
  assert.match(home, /Payments not live yet/);
  for (const link of ['href="/docs/setup"', 'href="/dashboard"', 'href="/llms.txt"', "https://github.com/spiritmoney/kingsauth"]) assert.ok(home.includes(link), link);
  assert.doesNotMatch(home, /\u2014/, "no em dashes");
  assert.doesNotMatch(home, /better.?auth/i, "no other product is named");
});

test("every link, script and style on the site answers, every anchor is on its page, and a broken one is caught", async () => {
  const good = await checkSite(app.baseURL);
  assert.deepEqual(good.problems, []);
  assert.ok(good.checked > 500 && good.pages >= 60);
  const bad = await checkSite(app.baseURL, [{ path: "/docs/setup", html: '<a href="/nowhere">x</a><a href="/docs/config#no-such-section">y</a>' }]);
  assert.ok(bad.problems.some((p) => /nowhere.*404/.test(p)));
  assert.ok(bad.problems.some((p) => /no-such-section/.test(p)));
});

test("no writing-rule slips reach the site: no em dashes, no other product named, in the pages", () => {
  for (const s of sources) {
    const t = readFileSync(join(docs, s), "utf8");
    assert.ok(!t.includes("\u2014"), `${s} has an em dash`);
    if (s !== "release/site-plan.md" && s !== "release/docs-review.md") assert.doesNotMatch(t, /better.?auth/i, `${s} names another product`);
  }
});
