// Entitlements: short-lived, Ed25519-signed statements that a project is on
// a plan. The engine pins the public key and checks them (see
// engine/wallet/service/entitlement.go); the format must match.
//
//   "ke1." + base64url(payload JSON) + "." + base64url(signature)
//   signature = Ed25519 over "kingsauth entitlement v1\0" + payload

import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

export interface Entitlement {
  v: 1;
  kid: string;
  project: string;
  plan: "free" | "pro";
  features: string[];
  /** The project is over its free quota: the engine stops new sends until next month or an upgrade. */
  blocked?: boolean;
  /** Why: "quota" or "disabled" (the kill switch). Disabled turns Pro features off but never stops plain sends. */
  reason?: string;
  issuedAt: number;
  expiresAt: number;
}

export const PRO_FEATURES = ["paymaster", "feeToken", "sessionKeys"];

/** How long an entitlement lasts. The engine asks again every hour and adds a day of grace. */
export const ENTITLEMENT_SECONDS = 24 * 3600;

const DOMAIN = Buffer.from("kingsauth entitlement v1\0");
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");

// PKCS#8 prefix for an Ed25519 private key seed.
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function privateKeyFromSeed(seed: Buffer): KeyObject {
  if (seed.length !== 32) throw new Error("the entitlement seed must be 32 bytes");
  return createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
}

/** The public key as the engine pins it: 32 bytes, hex. */
export function publicKeyHex(key: KeyObject): string {
  const der = createPublicKey(key).export({ format: "der", type: "spki" }) as Buffer;
  return der.subarray(der.length - 32).toString("hex");
}

/** The development key: its seed is public. The engine's default build pins it. Never use it in production. */
export function developmentKey(): { kid: string; key: KeyObject } {
  return { kid: "dev", key: privateKeyFromSeed(createHash("sha256").update("kingsauth development entitlement key").digest()) };
}

export function issue(signer: { kid: string; key: KeyObject }, e: Omit<Entitlement, "v" | "kid">): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, kid: signer.kid, ...e }));
  const sig = sign(null, Buffer.concat([DOMAIN, payload]), signer.key);
  return `ke1.${b64(payload)}.${b64(sig)}`;
}

/** Checks a token the way the engine does (used by tests and by the usage page). */
export function check(token: string, publicKeys: Record<string, KeyObject>): Entitlement | null {
  const m = /^ke1\.([\w-]+)\.([\w-]+)$/.exec(token);
  if (!m) return null;
  const payload = Buffer.from(m[1], "base64url");
  let e: Entitlement;
  try { e = JSON.parse(payload.toString()); } catch { return null; }
  const key = publicKeys[e.kid];
  if (!key || !verify(null, Buffer.concat([DOMAIN, payload]), key, Buffer.from(m[2], "base64url"))) return null;
  return e;
}
