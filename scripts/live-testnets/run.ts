// Runs the wallet suite on real test networks, or on a local rehearsal chain.
//
//   node run.ts                       the chains that have an RPC address in the environment
//   node run.ts --chains base-sepolia,polygon-amoy
//   node run.ts --local               a throwaway chain on this machine: nothing to buy, nothing to keep
//
// Environment (per chain, CHAIN is the key in capitals with underscores):
//   TESTNET_FUNDER_KEY       a test-only private key that holds free test coins (never a real key)
//   CHAIN_RPC_URL            required to run the chain
//   CHAIN_BUNDLER_URL        optional: turns on the smart account steps
//   CHAIN_PAYMASTER_URL      optional (or PAYMASTER_URL): turns on the sponsored send
//   PAYMASTER_CONTEXT        optional JSON for the paymaster, such as {"sponsorshipPolicyId":"..."}
//   CHAIN_TEST_TOKEN         optional: an existing test token; one is deployed when this is empty
//
// Output: JSON files and a Markdown summary in --out (default ./live-out), the GitHub job summary
// when GITHUB_STEP_SUMMARY is set, and a block in the file named by --record.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { LIVE_CHAINS, envKey, findChain } from "./src/chains.ts";
import { chainOk, recordRun, summaryMarkdown, type ChainRun } from "./src/report.ts";
import { runChain, type ChainSetup } from "./src/scenario.ts";
import { startLocalChain, startRehearsalPaymaster } from "./src/local.ts";
import { scrubber } from "./src/util.ts";

const { values: v } = parseArgs({ options: { chains: { type: "string" }, local: { type: "boolean" }, out: { type: "string", default: "live-out" }, record: { type: "string" } } });
const env = process.env;
// The first account of every local anvil chain. Public, and worth nothing.
const ANVIL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const keys = v.chains ? v.chains.split(",").map((s) => findChain(s.trim()).key) : LIVE_CHAINS.map((c) => c.key);
const funderKey = (v.local ? ANVIL_KEY : (env.TESTNET_FUNDER_KEY ?? "").trim()) as `0x${string}`;
const secrets = [funderKey, funderKey.replace(/^0x/, ""), ...keys.flatMap((k) => [env[`${envKey(k)}_RPC_URL`], env[`${envKey(k)}_BUNDLER_URL`], env[`${envKey(k)}_PAYMASTER_URL`], env.PAYMASTER_URL]), env.PAYMASTER_CONTEXT];
const scrub = scrubber(v.local ? [] : secrets);
const log = (line: string) => console.log(scrub(line));

if (!v.local && !funderKey) {
  log("TESTNET_FUNDER_KEY is not set, so there is nothing to run. Set it (a test-only key) to run on test networks.");
  process.exit(0);
}
if (!v.local && !/^0x[0-9a-fA-F]{64}$/.test(funderKey)) {
  log("TESTNET_FUNDER_KEY is not a private key (0x and 64 hex characters).");
  process.exit(1);
}

const runs: ChainRun[] = [];
const cleanups: (() => void)[] = [];
try {
  for (const key of keys) {
    const chain = findChain(key);
    const base = envKey(key);
    let setup: ChainSetup;
    if (v.local) {
      const local = await startLocalChain(chain.id);
      cleanups.push(local.stop);
      const pm = await startRehearsalPaymaster(local.rpcUrl, chain.id, funderKey);
      cleanups.push(pm.stop);
      setup = { chain, rpcUrl: local.rpcUrl, bundlerUrl: local.bundlerUrl, paymasterUrl: pm.url };
    } else {
      const rpcUrl = (env[`${base}_RPC_URL`] ?? "").trim();
      if (!rpcUrl) { log(`${chain.name}: no ${base}_RPC_URL, skipped.`); continue; }
      let context: Record<string, unknown> | undefined;
      if (env.PAYMASTER_CONTEXT) { try { context = JSON.parse(env.PAYMASTER_CONTEXT); } catch { log("PAYMASTER_CONTEXT is not valid JSON, so it is ignored."); } }
      setup = {
        chain, rpcUrl, bundlerUrl: (env[`${base}_BUNDLER_URL`] ?? "").trim() || undefined,
        paymasterUrl: (env[`${base}_PAYMASTER_URL`] ?? env.PAYMASTER_URL ?? "").trim() || undefined, paymasterContext: context,
        tokenAddress: (env[`${base}_TEST_TOKEN`] ?? "").trim() || undefined,
      };
    }
    runs.push(await runChain(setup, { mode: v.local ? "local" : "live", funderKey, scrub, log }));
  }
} finally {
  for (const stop of cleanups) stop();
}

mkdirSync(v.out!, { recursive: true });
for (const r of runs) writeFileSync(join(v.out!, `run-${r.chain}.json`), JSON.stringify(r, null, 2) + "\n");
const md = runs.length ? summaryMarkdown(runs) : "## Test network run\n\nNo chain had an RPC address set, so nothing ran.\n";
writeFileSync(join(v.out!, "summary.md"), md);
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, scrub(md) + "\n");
if (v.record && runs.length) recordRun(v.record, runs, `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC${v.local ? " (local rehearsal)" : ""}`);
log("\n" + md);
process.exit(runs.every(chainOk) ? 0 : 1);
