// What a serverless host packs into the sign-in function. The build lists the
// files each route reads (the `.nft.json` next to it); engine.wasm must be on
// that list, or sign-in fails on the host with "file not found". Run
// `npm run build` first.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const server = resolve(import.meta.dirname, "../.next/server/app");
assert.ok(existsSync(server), "Build the dashboard first: npm run build -w kingsauth-next-web");

function trace(route: string) {
  const file = resolve(server, route.endsWith("page") ? route + ".js.nft.json" : route + "/route.js.nft.json");
  const files = (JSON.parse(readFileSync(file, "utf8")).files as string[]).map((f) => resolve(dirname(file), f));
  const bytes = files.reduce((n, f) => n + (existsSync(f) && statSync(f).isFile() ? statSync(f).size : 0), 0);
  return { files, bytes };
}

for (const route of ["api/auth/[...all]", "dashboard/api/[[...path]]", "dashboard/page", "dashboard/projects/[id]/[[...tab]]/page", "dashboard/accept-invitation/page"]) {
  test(`${route}: the engine is in the function, the wallet module is not, and it stays small`, () => {
    const { files, bytes } = trace(route);
    const names = files.map((f) => f.split("/").slice(-2).join("/"));
    for (const need of ["dist/engine.wasm", "dist/engine.wasm.sha256", "dist/wasm_exec.js"]) assert.ok(names.includes(need), `${need} is not traced`);
    assert.ok(!names.includes("dist/wallet.wasm"), "wallet.wasm (8 MB) is not used here");
    assert.ok(!files.some((f) => f.includes("engine-enterprise")), "the enterprise engine is not used here");
    assert.ok(files.some((f) => f.endsWith("migrations/0001_init.sql")), "the migrations are traced");
    console.log(`# ${route}: ${files.length} files, ${(bytes / 1e6).toFixed(2)} MB`);
    assert.ok(bytes < 20e6, `the function is ${(bytes / 1e6).toFixed(1)} MB, more than the 20 MB this app should need`);
  });
}

test("the landing page and every docs page are built once, as files, with no function to run", () => {
  assert.ok(existsSync(resolve(server, "index.html")), "the landing page is a file");
  assert.ok(existsSync(resolve(server, "docs.html")), "the docs home is a file");
  for (const page of ["setup", "routes", "wallet-service/runbook"]) assert.ok(existsSync(resolve(server, `docs/${page}.html`)), `${page} is a file`);
  // A page that is a file keeps its address inside the engine out of its trace.
  const names = JSON.parse(readFileSync(resolve(server, "page.js.nft.json"), "utf8")).files as string[];
  assert.ok(!names.some((f) => f.includes("engine.wasm")), "the landing page does not carry the engine");
});
