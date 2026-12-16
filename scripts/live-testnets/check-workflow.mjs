// Fails when .github/workflows/live-testnets.yml drifts from the runner:
// every chain the runner knows is in the matrix with the right secret prefix,
// and nothing prints the funder key.
import { readFileSync } from "node:fs";

const yml = readFileSync(new URL("../../.github/workflows/live-testnets.yml", import.meta.url), "utf8");
const chains = readFileSync(new URL("./src/chains.ts", import.meta.url), "utf8");
const keys = [...chains.matchAll(/key: "([a-z-]+)", id:/g)].map((m) => m[1]);
let bad = 0;
const fail = (m) => { console.error("FAIL: " + m); bad++; };
if (keys.length !== 6) fail(`expected six chains, found ${keys.length}`);
for (const k of keys) {
  const prefix = k.toUpperCase().replace(/-/g, "_");
  if (!yml.includes(`{ chain: ${k}, prefix: ${prefix} }`)) fail(`the matrix lacks ${k} with prefix ${prefix}`);
}
for (const needed of ["workflow_dispatch", "schedule:", "TESTNET_FUNDER_KEY", "fork-test.sh", "testnet-runs", "LIVE_TESTNETS_ENABLED", "summary.sh", "gate.sh"]) if (!yml.includes(needed)) fail(`the workflow does not mention ${needed}`);
if (/echo[^\n]*\$\{?TESTNET_FUNDER_KEY|set -x|secrets\.TESTNET_FUNDER_KEY\s*\}\}"?\s*>>/.test(yml)) fail("the funder key may be printed");
if (/\$\{\{\s*inputs\.[a-z]+\s*\}\}/.test(yml.replace(/WANTED: \$\{\{ inputs\.chains \}\}/, ""))) fail("an input is used directly in a script; pass it through env");
if (bad) process.exit(1);
console.log(`The workflow covers ${keys.length} chains.`);
