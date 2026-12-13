// A rehearsal chain on this machine: anvil with the real Safe and EntryPoint
// code, and a stand-in bundler, started by the Go program in
// engine/wallet/internal/anviltest/cmd/localchain.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface LocalChain { rpcUrl: string; bundlerUrl: string; stop: () => void }

export function startLocalChain(chainId: number): Promise<LocalChain> {
  const engine = fileURLToPath(new URL("../../../engine/", import.meta.url));
  const tmp = process.env.TMPDIR ?? "/tmp";
  return new Promise((resolve, reject) => {
    // Build first, so stopping it stops the program itself and not a wrapper around it.
    const bin = `${tmp}/kingsauth-localchain-${chainId}`;
    const child = spawn("sh", ["-c", `go build -o "${bin}" ./wallet/internal/anviltest/cmd/localchain && exec "${bin}" -chain-id ${chainId}`], { cwd: engine, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", done = false;
    const stop = () => { child.kill("SIGTERM"); };
    const timer = setTimeout(() => { stop(); reject(new Error("The local chain did not start in time. " + err.slice(-300))); }, 240_000);
    child.stderr.on("data", (d) => (err += d));
    child.stdout.on("data", (d) => {
      out += d;
      const line = out.split("\n").find((l) => l.startsWith("{"));
      if (!line || done) return;
      done = true;
      clearTimeout(timer);
      const j = JSON.parse(line);
      resolve({ rpcUrl: j.rpcUrl, bundlerUrl: j.bundlerUrl, stop });
    });
    child.on("exit", (code) => { clearTimeout(timer); if (!done) reject(new Error(`The local chain stopped (${code}). ${err.slice(-300)}`)); });
  });
}

// ---- a paymaster for the rehearsal ----
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createPublicClient, createWalletClient, defineChain, http, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ENTRY_POINT_V07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

/**
 * Deploys a paymaster that pays for everything, funds its EntryPoint deposit,
 * and answers ERC-7677 calls for it. Only for the local chain.
 */
export async function startRehearsalPaymaster(rpcUrl: string, chainId: number, funderKey: Hex): Promise<{ url: string; stop: () => void }> {
  const c = JSON.parse(readFileSync(new URL("../contracts/paymaster.json", import.meta.url), "utf8")) as { abi: any[]; bytecode: Hex };
  const chain = defineChain({ id: chainId, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
  const account = privateKeyToAccount(funderKey);
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  const hash = await wallet.deployContract({ account, chain, abi: c.abi, bytecode: c.bytecode, args: [ENTRY_POINT_V07], value: parseEther("5") });
  const paymaster = (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const call = JSON.parse(body || "{}");
      const ok = ["pm_getPaymasterStubData", "pm_getPaymasterData"].includes(call.method);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(ok
        ? { jsonrpc: "2.0", id: call.id, result: { paymaster, paymasterData: "0x", paymasterVerificationGasLimit: "0x30d40", paymasterPostOpGasLimit: "0x186a0" } }
        : { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: "no such method" } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, stop: () => server.close() };
}
