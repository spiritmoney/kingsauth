import type { NextConfig } from "next";
import { resolve } from "node:path";

const repoRoot = resolve(process.cwd(), "../..");

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // kingsauth loads its WebAssembly engine from its own folder on disk, so it
  // stays a real package at run time instead of being bundled.
  serverExternalPackages: ["kingsauth", "pg"],
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: {
    "/api/auth/[...all]": ["../../packages/kingsauth/dist/{engine.wasm,engine.wasm.sha256,wallet.wasm,wallet.wasm.sha256,wasm_exec.js,checksums.js}", "../../packages/kingsauth/migrations/*.sql"],
  },
  outputFileTracingExcludes: { "*": ["../../packages/kingsauth-enterprise/**", "../../engine/**", "**/*.map"] },
  // `kingsauth` is a package of this repository, linked into node_modules. It is
  // named as an external so the bundler leaves it alone (it loads its own .wasm files).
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
