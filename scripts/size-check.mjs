#!/usr/bin/env node
// Reports what each package weighs when installed, and fails if the core
// package is over its limit. Sizes come from `npm pack --dry-run`, which lists
// exactly the files that would be published.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIMIT = 15 * 1024 * 1024; // core package, installed
const packages = ["packages/kingsauth", "packages/kingsauth-enterprise"];
const mb = (n) => (n / 1024 / 1024).toFixed(2) + " MB";

let failed = false;
const report = [];
for (const dir of packages) {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: join(root, dir), encoding: "utf8" });
  const [info] = JSON.parse(out);
  const name = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")).name;
  report.push({ name, files: info.files.length, installedBytes: info.unpackedSize, downloadBytes: info.size });
  console.log(`${name.padEnd(24)} installed ${mb(info.unpackedSize).padStart(9)}   download ${mb(info.size).padStart(9)}   ${info.files.length} files`);
  if (dir === "packages/kingsauth" && info.unpackedSize >= LIMIT) {
    console.error(`${name} is ${mb(info.unpackedSize)} installed. The limit is ${mb(LIMIT)}.`);
    failed = true;
  }
}
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
process.exit(failed ? 1 : 0);
