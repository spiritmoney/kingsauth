// Merges the per-chain results of one workflow run into docs/release/testnet-runs.md.
//   node record.ts --in <folder with run-*.json files> --file docs/release/testnet-runs.md --id "2027-01-04 03:17 UTC"
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { LIVE_CHAINS } from "./src/chains.ts";
import { recordRun, type ChainRun } from "./src/report.ts";

const { values: v } = parseArgs({ options: { in: { type: "string" }, file: { type: "string" }, id: { type: "string" } } });
if (!v.in || !v.file) { console.error("Usage: node record.ts --in <folder> --file <testnet-runs.md> [--id <label>]"); process.exit(2); }

function find(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? find(p) : /^run-.*\.json$/.test(n) ? [p] : [];
  });
}
const order = LIVE_CHAINS.map((c) => c.key as string);
const runs = find(v.in).map((p) => JSON.parse(readFileSync(p, "utf8")) as ChainRun).sort((a, b) => order.indexOf(a.chain) - order.indexOf(b.chain));
if (!runs.length) { console.log("No results to record."); process.exit(0); }
recordRun(v.file, runs, v.id ?? new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC");
console.log(`Recorded ${runs.length} chain(s) in ${v.file}.`);
