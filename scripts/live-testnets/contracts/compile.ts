// Compiles the contracts into token.json (the test token the runner deploys on test networks)
// and paymaster.json (a sponsor for the local rehearsal only).
// Run again only when the contract changes: `npm run compile -w kingsauth-live-testnets`.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const solc = createRequire(import.meta.url)("solc");
const files = ["TestToken.sol", "RehearsalPaymaster.sol"];
const sources = Object.fromEntries(files.map((f) => [f, { content: readFileSync(new URL("./" + f, import.meta.url), "utf8") }]));
const out = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources,
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
})));
const errors = (out.errors ?? []).filter((e: any) => e.severity === "error");
if (errors.length) { console.error(errors.map((e: any) => e.formattedMessage).join("\n")); process.exit(1); }
const write = (file: string, contract: string, name: string) => {
  const c = out.contracts[file][contract];
  writeFileSync(new URL(`./${name}.json`, import.meta.url), JSON.stringify({ compiler: `solc ${solc.version()}`, abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2) + "\n");
  console.log(`${name}.json written, ${c.evm.bytecode.object.length / 2} bytes`);
};
write("TestToken.sol", "KingsAuthTestToken", "token");
write("RehearsalPaymaster.sol", "RehearsalPaymaster", "paymaster");
