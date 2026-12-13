// Checks the whole site as it is served: the landing page, every docs page, the
// dashboard's first page, llms.txt and the Markdown copies. Every link, script,
// style and image that points inside this site must answer 200, and every
// #anchor must be an id on the page it points at. Links to other sites are not
// fetched.
//
//   SITE_URL=http://127.0.0.1:3110 node scripts/check-links.ts   (a running server)
//   node scripts/check-links.ts                                    (starts its own, in demo mode, after `npm run build`)
//
// Exit code 1 when anything is broken.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { posix, resolve } from "node:path";

export interface Report { problems: string[]; checked: number; pages: number }

type Fetched = { status: number; type: string; text: string | null; url: string };

export async function checkSite(base: string, extra: { path: string; html: string }[] = []): Promise<Report> {
  const cache = new Map<string, Fetched>();
  const ids = new Map<string, Set<string>>();
  const problems: string[] = [];
  let checked = 0;

  async function get(path: string): Promise<Fetched> {
    let hit = cache.get(path);
    if (!hit) {
      const res = await fetch(base + path, { redirect: "follow" });
      const type = res.headers.get("content-type") ?? "";
      const text = /html|text|json|javascript|css/.test(type) ? await res.text() : (await res.arrayBuffer(), null);
      hit = { status: res.status, type, text, url: new URL(res.url).pathname };
      cache.set(path, hit);
    }
    return hit;
  }
  const idsOf = (key: string, html: string) => {
    let set = ids.get(key);
    if (!set) ids.set(key, (set = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))));
    return set;
  };
  // A Markdown copy's heading ids are those of its web page.
  const pageOfMarkdown = (path: string) => (posix.basename(path) === "README.md" ? posix.dirname(path) : path.replace(/\.md$/, ""));

  async function check(from: string, href: string) {
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return;
    checked++;
    const [pathPart, hash] = href.split("#");
    const target = pathPart ? posix.normalize(pathPart.startsWith("/") ? pathPart : posix.join(posix.dirname(from.endsWith("/") ? from + "x" : from), pathPart)) : from;
    const got = await get(target);
    if (got.status !== 200) return void problems.push(`${from}: "${href}" answers ${got.status} (${target})`);
    if (hash && /html/.test(got.type)) {
      if (!idsOf(got.url, got.text!).has(decodeURIComponent(hash))) problems.push(`${from}: "${href}" points at #${hash}, which is not on ${got.url}`);
    } else if (hash && target.endsWith(".md")) {
      const page = await get(pageOfMarkdown(target));
      if (page.status === 200 && !idsOf(page.url, page.text!).has(decodeURIComponent(hash))) problems.push(`${from}: "${href}" points at #${hash}, which is not on ${page.url}`);
    }
  }

  // The docs pages come from the search index, which lists every one of them.
  const index = (await (await fetch(base + "/docs/search-index.json")).json()) as { p: string }[];
  const docs = [...new Set(index.map((e) => e.p))];
  const pages = ["/", "/dashboard", ...docs];
  for (const page of pages) {
    const got = await get(page);
    if (got.status !== 200) {
      problems.push(`${page} answers ${got.status}`);
      continue;
    }
    for (const m of got.text!.matchAll(/\s(?:href|src)="([^"]*)"/g)) await check(page, m[1].replace(/&amp;/g, "&"));
  }
  for (const e of extra) for (const m of e.html.matchAll(/\s(?:href|src)="([^"]*)"/g)) await check(e.path, m[1]);

  // Markdown copies and llms.txt: the links in their text.
  const markdown = ["/llms.txt", ...docs.map((p) => (p === "/docs" ? "/docs/README.md" : `${p}.md`))];
  for (let path of markdown) {
    let got = await get(path);
    if (got.status !== 200 && path.endsWith(".md")) {
      path = path.replace(/\.md$/, "/README.md"); // a folder's own page
      got = await get(path);
    }
    if (got.status !== 200) {
      problems.push(`${path} answers ${got.status}`);
      continue;
    }
    const body = got.text!.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) await check(path, m[1]);
  }
  return { problems, checked, pages: pages.length };
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}

if (import.meta.main) {
  let url = process.env.SITE_URL;
  let child: ReturnType<typeof spawn> | undefined;
  if (!url) {
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
    child = spawn(process.execPath, [next, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1", KINGSAUTH_URL: url },
      stdio: "ignore",
    });
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(url + "/")).ok) break; } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  try {
    const { problems, checked, pages } = await checkSite(url);
    if (problems.length) {
      console.error(`Broken links (${problems.length}):\n` + problems.map((p) => "  " + p).join("\n"));
      process.exitCode = 1;
    } else console.log(`site: ${checked} links checked on ${pages} pages and the Markdown copies, none broken`);
  } finally {
    child?.kill("SIGTERM");
  }
}
