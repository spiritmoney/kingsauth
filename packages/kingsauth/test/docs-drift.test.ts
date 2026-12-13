// The docs name the command-line flags and package names. These tests fail
// when the docs and the code say different things. (Routes and error codes are
// checked on the engine side, in engine/engine/docs_test.go.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cliFlags } from "../src/cli.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");

test("docs list every command-line flag, and only those", () => {
  const doc = read("docs/reference.md");
  const documented = new Set([...doc.matchAll(/^\| `(--[a-z-]+)[ `]/gm)].map((m) => m[1]));
  const actual = new Set(Object.values(cliFlags).flat());
  assert.deepEqual([...documented].sort(), [...actual].sort());
  for (const flag of actual) assert.ok(read("llms.txt").includes(flag), `llms.txt does not mention ${flag}`);
});

test("docs mention the KingsChat settings by their real names", () => {
  const doc = read("docs/kingschat.md");
  for (const word of ["clientId", "apiKey", "/api/auth/callback/kingschat", "/api/auth/kingschat/code", "kingschat-redirect-url-test"]) {
    assert.ok(doc.includes(word), `docs/kingschat.md does not mention ${word}`);
  }
});

test("package names in generated files and docs match packages/names.json", () => {
  const r = spawnSync(process.execPath, [root + "scripts/apply-names.mjs", "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
