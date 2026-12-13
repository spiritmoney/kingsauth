#!/usr/bin/env node
// The demo signs people in with the `kingsauth` package of this repository, which has to be
// built once (it compiles the Go engines to WebAssembly). Skips the work when it is already
// built. On a machine without Go (a hosting build image), scripts/ensure-go.sh fetches it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd(), "../..");
const built = ["packages/kingsauth/dist/engine.wasm", "packages/kingsauth/dist/wallet.wasm", "packages/kingsauth/lib/index.js"].every((f) => existsSync(resolve(root, f)));
if (built && !process.env.KINGSAUTH_REBUILD) {
  console.log("kingsauth is already built (set KINGSAUTH_REBUILD=1 to build it again)");
  process.exit(0);
}
const r = spawnSync("bash", ["-c", `. scripts/ensure-go.sh && npm run build -w kingsauth`], { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
