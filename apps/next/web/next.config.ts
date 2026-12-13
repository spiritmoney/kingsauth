import type { NextConfig } from "next";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { demoProblem } from "./lib/env.ts";

// Demo mode shows made-up data and signs anyone in. In production it must be
// asked for twice (KINGSAUTH_DEMO=1 and KINGSAUTH_DEMO_ALLOW=1), so it cannot
// ship by accident. This file is read by `next build` and by `next start`, so
// either one stops here.
const problem = demoProblem();
if (problem) throw new Error(problem);

const repoRoot = resolve(process.cwd(), "../../..");

// The docs used to live at the site's root (/setup/, /setup.md). They are under
// /docs now, so each old address is sent there. Every page is listed from the
// docs/ folder, so a new page needs nothing here.
function oldDocsRedirects() {
  const dir = join(repoRoot, "docs");
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  (function walk(d: string, base = "") {
    for (const name of readdirSync(d).sort()) {
      const rel = base ? `${base}/${name}` : name;
      if (statSync(join(d, name)).isDirectory()) walk(join(d, name), rel);
      else if (name.endsWith(".md")) found.push(rel);
    }
  })(dir);
  const out: { source: string; destination: string; permanent: boolean }[] = [];
  for (const src of found) {
    const folder = posix.dirname(src);
    const stem = basename(src) === "README.md" ? (folder === "." ? "" : folder) : src.replace(/\.md$/, "");
    const page = stem ? `/docs/${stem}` : "/docs";
    // The app's own addresses win: /dashboard is the dashboard, not the docs page of that name.
    const taken = /^(dashboard|api)(\/|$)/.test(stem);
    if (stem && !taken) for (const from of [`/${stem}`, `/${stem}.html`, `/${stem}/index.html`]) out.push({ source: from, destination: page, permanent: true });
    else if (!stem) out.push({ source: "/index.html", destination: "/docs", permanent: true });
    out.push({ source: `/${src}`, destination: `/docs/${src}`, permanent: true });
  }
  return out;
}

const engineFiles = ["../../../packages/kingsauth/dist/{engine.wasm,engine.wasm.sha256,wasm_exec.js,checksums.js}", "../../../packages/kingsauth/migrations/*.sql"];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // kingsauth loads its WebAssembly engine from its own folder on disk, so it
  // stays a real package at run time instead of being bundled.
  serverExternalPackages: ["kingsauth", "pg"],
  // The repository root: the traced function may include files from the
  // workspace package (packages/kingsauth).
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // The engine files the sign-in route reads at run time. The wallet module
  // (wallet.wasm, 8 MB) is not used here, so it is left out.
  outputFileTracingIncludes: Object.fromEntries(
    ["/api/auth/[...all]", "/dashboard", "/dashboard/projects/[id]/[[...tab]]", "/dashboard/accept-invitation", "/dashboard/api/[[...path]]"].map((route) => [route, engineFiles]),
  ),
  outputFileTracingExcludes: {
    "*": ["../../../packages/kingsauth/dist/wallet.wasm", "../../../packages/kingsauth-enterprise/**", "../../../engine/**", "**/*.map"],
  },
  // `kingsauth` is a package of this repository, linked into node_modules.
  // Left alone, the bundler follows the link, sees ordinary source files and
  // bundles them, which breaks the engine's loading of its own .wasm files. So
  // it is named as an external: it stays where it is and is loaded as a
  // package, the way it is when installed from npm. (This needs the webpack
  // build, see the "build" script.)
  webpack(config, { isServer }) {
    if (isServer) {
      const own = ({ request }: { request?: string }, done: (error?: Error | null, result?: string) => void) =>
        request && /^kingsauth(\/|$)/.test(request) ? done(null, `module ${request}`) : done();
      config.externals = [own, ...[config.externals ?? []].flat()];
    }
    return config;
  },
  async redirects() {
    return [
      ...oldDocsRedirects(),
      { source: "/projects/:id", destination: "/dashboard/projects/:id", permanent: true },
      { source: "/accept-invitation", destination: "/dashboard/accept-invitation", permanent: true },
      { source: "/search-index.json", destination: "/docs/search-index.json", permanent: true },
    ];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "x-content-type-options", value: "nosniff" },
        { key: "referrer-policy", value: "no-referrer" },
        { key: "x-frame-options", value: "DENY" },
      ],
    }];
  },
};
export default config;
