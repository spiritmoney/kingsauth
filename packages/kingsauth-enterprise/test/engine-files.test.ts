// The add-on points at one engine file, and its checksum matches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { engineFiles } from "../src/index.ts";

test("the engine file and its checksum are where the add-on says", () => {
  const f = engineFiles();
  assert.equal(f.edition, "enterprise");
  const actual = createHash("sha256").update(readFileSync(f.wasm)).digest("hex");
  assert.equal(readFileSync(f.sha256, "utf8").trim(), actual);
});
