// Makes the key pair that signs entitlements.
//
//   node scripts/entitlement-key.ts k1
//
// Prints the private seed (ENTITLEMENT_SEED, for the service only) and the
// value to pin in wallet.wasm (KINGSAUTH_ENTITLEMENT_KEYS at build time).
// Keep the seed in your secret store. It is not saved anywhere else.
import { randomBytes } from "node:crypto";
import { privateKeyFromSeed, publicKeyHex } from "../src/entitlement.ts";

const kid = process.argv[2] ?? "k1";
if (!/^[a-z0-9]{1,16}$/.test(kid) || kid === "dev") { console.error("Give an id of lower-case letters and digits, not \"dev\", such as k1."); process.exit(2); }
const seed = randomBytes(32);
console.log(`ENTITLEMENT_KID=${kid}`);
console.log(`ENTITLEMENT_SEED=${seed.toString("hex")}`);
console.log(`\n# Build wallet.wasm with the public half pinned (add several, comma separated, while rotating):`);
console.log(`KINGSAUTH_ENTITLEMENT_KEYS=${kid}:${publicKeyHex(privateKeyFromSeed(seed))}`);
