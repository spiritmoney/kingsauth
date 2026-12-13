// The core package loads the enterprise add-on only when asked, and says what
// to install when it is not there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { kingsAuth, memoryAdapter } from "../src/index.ts";
import { enterprisePackage } from "../src/names.ts";

const origin = "http://localhost:3000";
const base = { baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin] };
const edition = async (auth: ReturnType<typeof kingsAuth>) =>
  (await (await auth.handler(new Request(origin + "/api/auth/ok"))).json()).edition;

test("by default the core engine runs, even if the add-on is installed", async () => {
  assert.equal(await edition(kingsAuth({ ...base, database: memoryAdapter() })), "core");
});

test("with enterprise turned on, the add-on's engine runs", async (t) => {
  let auth;
  try {
    auth = kingsAuth({ ...base, database: memoryAdapter(), enterprise: { enabled: true } });
  } catch (e) {
    return t.skip(`add-on not linked: ${(e as Error).message}`);
  }
  assert.equal(await edition(auth), "enterprise");
  // Both engines can live in one process.
  assert.equal(await edition(kingsAuth({ ...base, database: memoryAdapter() })), "core");
});

test("with enterprise turned on and no add-on installed, the error names the package", () => {
  // A copy of the package in a folder with no node_modules above it.
  const dir = mkdtempSync(join(tmpdir(), "kingsauth-alone-"));
  cpSync(fileURLToPath(new URL("../src", import.meta.url)), join(dir, "src"), { recursive: true });
  const script = `
    import { kingsAuth, memoryAdapter } from ${JSON.stringify(join(dir, "src/index.ts"))};
    try {
      kingsAuth({ baseURL: "http://localhost:3000", secret: "x".repeat(32), trustedOrigins: ["http://localhost:3000"],
        database: memoryAdapter(), enterprise: { enabled: true } });
      console.log("NO ERROR");
    } catch (e) { console.log(e.message); }`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", cwd: dir });
  assert.match(r.stdout, new RegExp(`${enterprisePackage.replace("/", "\\/")} is not installed`));
  assert.match(r.stdout, new RegExp(`npm install ${enterprisePackage.replace("/", "\\/")}`));
});
