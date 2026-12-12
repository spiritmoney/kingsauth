// A software passkey authenticator for tests. It makes real ES256 or RS256
// credentials and answers WebAuthn options the way a browser's
// navigator.credentials and PublicKeyCredential.toJSON() would.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

type CBOR = number | Uint8Array | string | boolean | [CBOR, CBOR][];

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}

/** Encodes numbers, bytes, text, booleans and maps (as [key, value] pairs). */
export function cbor(v: CBOR): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const s = Buffer.from(v); return Buffer.concat([head(3, s.length), s]); }
  if (typeof v === "boolean") return Buffer.from([v ? 0xf5 : 0xf4]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.length), ...v.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  count = 0;
  origin: string;
  rpId: string;
  private key: KeyObject;
  private cose: Buffer;
  private userHandle = Buffer.alloc(0);

  readonly alg: "ES256" | "RS256";

  constructor(alg: "ES256" | "RS256", origin: string) {
    this.alg = alg;
    this.origin = origin;
    this.rpId = new URL(origin).hostname;
    if (alg === "ES256") {
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const jwk = publicKey.export({ format: "jwk" });
      this.key = privateKey;
      this.cose = cbor([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]);
    } else {
      const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const jwk = publicKey.export({ format: "jwk" });
      this.key = privateKey;
      this.cose = cbor([[1, 3], [3, -257], [-1, Buffer.from(jwk.n!, "base64url")], [-2, Buffer.from(jwk.e!, "base64url")]]);
    }
  }

  private authData(withCredential: boolean): Buffer {
    const flags = 0x01 | 0x04 | (withCredential ? 0x40 : 0); // present, verified, credential
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.count);
    const parts = [sha256(this.rpId), Buffer.from([flags]), count];
    if (withCredential) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), len, this.credentialId, this.cose);
    }
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  /** Answers creation options (navigator.credentials.create). */
  register(options: any) {
    this.userHandle = Buffer.from(options.user.id, "base64url");
    const att = cbor([["fmt", "none"], ["attStmt", []], ["authData", this.authData(true)]]);
    const id = b64(this.credentialId);
    return {
      id, rawId: id, type: "public-key",
      response: { clientDataJSON: b64(this.clientData("webauthn.create", options.challenge)), attestationObject: b64(att), transports: ["internal"] },
    };
  }

  /** Answers request options (navigator.credentials.get). */
  authenticate(options: any) {
    this.count++;
    const ad = this.authData(false);
    const cd = this.clientData("webauthn.get", options.challenge);
    const data = Buffer.concat([ad, sha256(cd)]);
    const signature = this.alg === "ES256" ? sign("sha256", data, { key: this.key, dsaEncoding: "der" }) : sign("sha256", data, this.key);
    const id = b64(this.credentialId);
    return {
      id, rawId: id, type: "public-key",
      response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(signature), userHandle: b64(this.userHandle) },
    };
  }
}
