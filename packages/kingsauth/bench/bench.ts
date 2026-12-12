// Phase 0 gate measurements: installed size, cold start, per-request cost.
// Run: node bench/bench.ts            (full report as JSON)
//      node bench/bench.ts --cold     (one cold start; used internally)
import { spawnSync } from "node:child_process";
import { statSync, readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const origin = "http://localhost:3000";

async function makeAuth() {
  const { kingsAuth, memoryAdapter } = await import("../src/index.ts");
  return kingsAuth({
    baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin],
    database: memoryAdapter(), emailAndPassword: { enabled: true },
  });
}

if (process.argv.includes("--cold")) {
  const t0 = performance.now();
  const auth = await makeAuth();
  const res = await auth.handler(new Request(origin + "/api/auth/ok"));
  await res.text();
  process.stdout.write(String(performance.now() - t0));
  process.exit(0);
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length * 0.95)]; };
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

function dirSize(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
    const p = join(dir, e.name);
    return sum + (e.isDirectory() ? dirSize(p) : statSync(p).size);
  }, 0);
}

// 1. Size
const wasm = readFileSync(join(root, "dist/engine.wasm"));
const size = {
  wasmBytes: wasm.length,
  wasmGzipBytes: gzipSync(wasm, { level: 9 }).length,
  installedBytes: dirSize(join(root, "dist")) + dirSize(join(root, "src")),
};

// 2. Cold start: fresh process, load + instantiate + first response.
const coldRuns: number[] = [];
for (let i = 0; i < 15; i++) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--cold"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  coldRuns.push(Number(r.stdout));
}

// 3. Per-request cost, warm. Engine path vs a plain JS handler that returns
//    the same response, so the difference is what KingsAuth adds.
const auth = await makeAuth();
const up = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
  method: "POST", headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ email: "bench@example.com", password: "correct horse" }),
}));
const cookie = up.headers.get("set-cookie")!.split(";")[0];

const jsBaseline = async (req: Request) => {
  await req.text();
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
};

async function timeEach(n: number, fn: () => Promise<Response>) {
  for (let i = 0; i < 200; i++) await (await fn()).text(); // warm up
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await (await fn()).text();
    xs.push(performance.now() - t);
  }
  return { medianMs: round(median(xs)), p95Ms: round(p95(xs)) };
}

const N = 3000;
const baseline = await timeEach(N, () => jsBaseline(new Request(origin + "/api/auth/ok")));
const ok = await timeEach(N, () => auth.handler(new Request(origin + "/api/auth/ok")));
const session = await timeEach(N, () => auth.handler(new Request(origin + "/api/auth/session", { headers: { cookie } })));

const signIn = () => auth.handler(new Request(origin + "/api/auth/sign-in/email", {
  method: "POST", headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ email: "bench@example.com", password: "correct horse" }),
}));
await signIn(); // first call also prepares the timing-equalizer hash
const t = performance.now();
await signIn();
const signInMs = round(performance.now() - t, 1);

const coldMedian = round(median(coldRuns), 1);
const overheadSession = round(session.medianMs - baseline.medianMs);

console.log(JSON.stringify({
  environment: { node: process.version, cpus: (await import("node:os")).cpus().length },
  size,
  coldStartMs: { median: coldMedian, p95: round(p95(coldRuns), 1), runs: coldRuns.map((x) => round(x, 1)) },
  perRequest: { jsBaseline: baseline, health: ok, sessionLookup: session, sessionOverheadMs: overheadSession },
  signInMs, passwordAlgorithm: (await import("../src/passwords.ts")).passwordAlgorithm,
  gate: {
    installedUnder15MB: size.installedBytes < 15 * 1024 * 1024,
    coldStartUnder300ms: coldMedian < 300,
    perRequestUnder5ms: overheadSession < 5,
  },
}, null, 2));
