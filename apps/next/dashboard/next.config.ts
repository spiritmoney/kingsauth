import type { NextConfig } from "next";
import { resolve } from "node:path";
import { demoProblem } from "./lib/env.ts";

// Demo mode shows made-up data and signs anyone in. In production it must be
// asked for twice (KINGSAUTH_DEMO=1 and KINGSAUTH_DEMO_ALLOW=1), so it cannot
// ship by accident. This file is read by `next build` and by `next start`, so
// either one stops here.
const problem = demoProblem();
if (problem) throw new Error(problem);

const repoRoot = resolve(process.cwd(), "../../..");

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
  outputFileTracingIncludes: {
    "/api/auth/[...all]": ["../../../packages/kingsauth/dist/{engine.wasm,engine.wasm.sha256,wasm_exec.js,checksums.js}", "../../../packages/kingsauth/migrations/*.sql"],
    "/dash/[[...path]]": ["../../../packages/kingsauth/dist/{engine.wasm,engine.wasm.sha256,wasm_exec.js,checksums.js}", "../../../packages/kingsauth/migrations/*.sql"],
  },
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
