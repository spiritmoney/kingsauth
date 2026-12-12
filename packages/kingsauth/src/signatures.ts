// Signature checks for the engine (hostapi.Signatures), on node:crypto, so
// the engine carries no verifier of its own. The engine hands over the
// message; it is hashed here with SHA-256.
import { constants, createPublicKey, verify, type KeyObject } from "node:crypto";

/**
 * Reports whether sig is a valid signature by key over data.
 * ES256: key is an uncompressed P-256 point (65 bytes), sig is DER.
 * RS256: key is PKCS #1 RSAPublicKey DER, sig is PKCS #1 v1.5.
 * Throws when the algorithm is unknown or the key cannot be read; a bad
 * signature is false.
 */
export function verifySignature(alg: string, key: Uint8Array, data: Uint8Array, sig: Uint8Array): boolean {
  let pub: KeyObject;
  if (alg === "ES256") {
    if (key.length !== 65 || key[0] !== 4) throw new Error("kingsauth: an ES256 key must be an uncompressed P-256 point");
    const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
    // Importing a JWK checks that the point is on the curve.
    pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(key.subarray(1, 33)), y: b64(key.subarray(33)) } });
    return check(() => verify("sha256", data, { key: pub, dsaEncoding: "der" }, sig));
  }
  if (alg === "RS256") {
    pub = createPublicKey({ format: "der", type: "pkcs1", key: Buffer.from(key) });
    if (pub.asymmetricKeyType !== "rsa") throw new Error("kingsauth: an RS256 key must be an RSA key");
    return check(() => verify("sha256", data, { key: pub, padding: constants.RSA_PKCS1_PADDING }, sig));
  }
  throw new Error(`kingsauth: unknown signature algorithm ${alg}`);
}

// A malformed signature can make OpenSSL throw rather than say no.
function check(fn: () => boolean): boolean {
  try {
    return fn();
  } catch {
    return false;
  }
}
