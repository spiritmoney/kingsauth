import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { developmentKey, issue, check, publicKeyHex, PRO_FEATURES } from "../src/entitlement.ts";
import { createPublicKey } from "node:crypto";

const vectorFile = new URL("../../../engine/wallet/service/testdata/entitlement.json", import.meta.url);

test("the development key is the one the engine pins by default", () => {
  assert.equal(publicKeyHex(developmentKey().key), "f27228fbf8a7aee32d10675241d24bd28614819d737b0361d3f77480bad0961d");
});

test("entitlements verify, and a flipped byte or another key does not", () => {
  const dev = developmentKey();
  const pub = { dev: createPublicKey(dev.key) };
  const token = issue(dev, { project: "prj12345678", plan: "pro", features: PRO_FEATURES, issuedAt: 1_800_000_000_000, expiresAt: 1_800_086_400_000 });
  assert.equal(check(token, pub)?.plan, "pro");
  const flipped = token.slice(0, 8) + (token[8] === "A" ? "B" : "A") + token.slice(9);
  assert.equal(check(flipped, pub), null);
  assert.equal(check(token, {}), null);
});

// The vector the Go engine checks against its pinned key
// (TestEntitlementVector). Regenerate with UPDATE_VECTORS=1.
test("the engine accepts what this service issues", () => {
  const dev = developmentKey();
  const now = 1_800_000_000_000;
  const token = issue(dev, { project: "prj12345678", plan: "pro", features: PRO_FEATURES, issuedAt: now, expiresAt: now + 86_400_000 });
  const vector = { token, project: "prj12345678", now: now + 60_000, plan: "pro" };
  if (process.env.UPDATE_VECTORS) writeFileSync(vectorFile, JSON.stringify(vector, null, 2) + "\n");
  assert.deepEqual(JSON.parse(readFileSync(vectorFile, "utf8")), vector);
});
