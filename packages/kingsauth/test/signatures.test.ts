// The host's signature checks must agree with Go's crypto/ecdsa and
// crypto/rsa on every vector the engine's own tests use
// (engine/engine/testdata/signatures.json): good, tampered and malformed
// signatures, and keys the host must refuse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifySignature } from "../src/signatures.ts";

const vectors = JSON.parse(readFileSync(new URL("../../../engine/engine/testdata/signatures.json", import.meta.url), "utf8")) as {
  name: string; alg: string; key: string; data: string; sig: string; valid: boolean; keyError?: boolean;
}[];

test("signatures: node:crypto agrees with the Go standard library on every vector", () => {
  assert.ok(vectors.length >= 60);
  const hex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
  for (const v of vectors) {
    if (v.keyError) {
      assert.throws(() => verifySignature(v.alg, hex(v.key), hex(v.data), hex(v.sig)), undefined, v.name);
      continue;
    }
    assert.equal(verifySignature(v.alg, hex(v.key), hex(v.data), hex(v.sig)), v.valid, v.name);
  }
});

test("signatures: unknown algorithms are refused", () => {
  assert.throws(() => verifySignature("EdDSA", new Uint8Array(32), new Uint8Array(1), new Uint8Array(64)));
});
