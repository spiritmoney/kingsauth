#!/usr/bin/env node
// The dashboard signs people in with the `kingsauth` package of this
// repository, which has to be built once (it compiles the Go engine to
// WebAssembly). Skips the work when it is already built, so a second build is
// quick. Needs Go 1.25 or later: on a machine without it (a hosting build
// image, for instance) scripts/ensure-go.sh fetches it first.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd(), "../../..");
const built = ["packages/kingsauth/dist/engine.wasm", "packages/kingsauth/lib/index.js"].every((f) => existsSync(resolve(root, f)));
if (built && !process.env.KINGSAUTH_REBUILD) {
  console.log("kingsauth is already built (set KINGSAUTH_REBUILD=1 to build it again)");
  process.exit(0);
}
const r = spawnSync("bash", ["-c", `. scripts/ensure-go.sh && npm run build -w kingsauth`], { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
