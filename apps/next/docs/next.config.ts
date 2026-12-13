import type { NextConfig } from "next";
import { resolve } from "node:path";

// The docs site is plain static files: no server, so any host can serve it.
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  // The repository root, so the build may read docs/ (the single source).
  turbopack: { root: resolve(process.cwd(), "../../..") },
};
export default config;
