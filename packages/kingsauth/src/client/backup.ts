// Sealing the backup piece of a wallet key, in the browser or Node, with
// WebCrypto only. KingsAuth's server never sees the passphrase or the
// passkey's PRF output, so it can never open a backup.

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 12;
/** The PRF input used when the app gives none. */
export const DEFAULT_PRF_SALT = enc.encode("kingsauth wallet backup v1 prf salt");

export function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function random(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

function aad(chain: string, address: string): Uint8Array<ArrayBuffer> {
  return enc.encode(`kingsauth wallet backup v1\0${chain}\0${address.toLowerCase()}`);
}

async function aesKeyFromPassphrase(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await subtle().importKey("raw", enc.encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

async function aesKeyFromPRF(secret: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>) {
  const base = await subtle().importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("kingsauth wallet backup v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

/** A backup file, as the person keeps it. Holds no secret in the clear. */
export interface BackupFile {
  kingsauth: "wallet-backup";
  v: 1;
  chain: string;
  address: string;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  iv: string;
  ciphertext: string;
}

/** A backup sealed with a passkey's PRF output. Stored by the server, which cannot open it. */
export interface PRFBlob {
  v: 1;
  kind: "prf";
  chain: string;
  address: string;
  credentialId?: string;
  prfSalt: string;
  hkdfSalt: string;
  iv: string;
  ciphertext: string;
}

/**
 * Seals backup pieces with a key made before the piece exists, so the slow
 * part (600,000 PBKDF2 rounds, or a passkey prompt) is over before the
 * device holds two pieces. The piece arrives as bytes and is wiped as soon
 * as it is sealed.
 */
export type BackupSealer<T> = (share: Uint8Array, address: string) => Promise<T>;

export async function prepareFileSeal(passphrase: string, chain: string): Promise<BackupSealer<BackupFile>> {
  const salt = random(16);
  const key = await aesKeyFromPassphrase(passphrase, salt, PBKDF2_ITERATIONS);
  return async (share, address) => {
    const iv = random(12);
    try {
      const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aad(chain, address) }, key, share as Uint8Array<ArrayBuffer>));
      return {
        kingsauth: "wallet-backup", v: 1, chain, address,
        kdf: { name: "PBKDF2-SHA256", iterations: PBKDF2_ITERATIONS, salt: b64(salt) },
        iv: b64(iv), ciphertext: b64(ct),
      };
    } finally {
      share.fill(0);
    }
  };
}

export async function preparePRFSeal(secret: Uint8Array<ArrayBuffer>, chain: string, prfSalt: Uint8Array<ArrayBuffer>, credentialId?: string): Promise<BackupSealer<PRFBlob>> {
  if (secret.length < 32) throw new Error("the PRF output must be at least 32 bytes");
  const hkdfSalt = random(16);
  const key = await aesKeyFromPRF(secret, hkdfSalt);
  return async (share, address) => {
    const iv = random(12);
    try {
      const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aad(chain, address) }, key, share as Uint8Array<ArrayBuffer>));
      return { v: 1, kind: "prf", chain, address, credentialId, prfSalt: b64(prfSalt), hkdfSalt: b64(hkdfSalt), iv: b64(iv), ciphertext: b64(ct) };
    } finally {
      share.fill(0);
    }
  };
}

export async function sealToFile(share: string, passphrase: string, chain: string, address: string): Promise<BackupFile> {
  return (await prepareFileSeal(passphrase, chain))(enc.encode(share), address);
}

export async function openFile(file: BackupFile, passphrase: string): Promise<string> {
  if (file?.kingsauth !== "wallet-backup" || file.v !== 1 || file.kdf?.name !== "PBKDF2-SHA256") {
    throw new Error("not a KingsAuth wallet backup file");
  }
  if (!(file.kdf.iterations >= 100_000 && file.kdf.iterations <= 10_000_000)) throw new Error("backup file has a bad iteration count");
  const key = await aesKeyFromPassphrase(passphrase, unb64(file.kdf.salt), file.kdf.iterations);
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: unb64(file.iv), additionalData: aad(file.chain, file.address) }, key, unb64(file.ciphertext));
  return new TextDecoder().decode(plain);
}

export async function sealWithPRF(share: string, secret: Uint8Array<ArrayBuffer>, chain: string, address: string, prfSalt: Uint8Array<ArrayBuffer>, credentialId?: string): Promise<PRFBlob> {
  return (await preparePRFSeal(secret, chain, prfSalt, credentialId))(enc.encode(share), address);
}

export async function openPRF(blob: PRFBlob, secret: Uint8Array<ArrayBuffer>): Promise<string> {
  if (blob?.v !== 1 || blob.kind !== "prf") throw new Error("not a KingsAuth passkey backup");
  const key = await aesKeyFromPRF(secret, unb64(blob.hkdfSalt));
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: unb64(blob.iv), additionalData: aad(blob.chain, blob.address) }, key, unb64(blob.ciphertext));
  return new TextDecoder().decode(plain);
}

/**
 * Asks a passkey for its PRF output (WebAuthn's prf extension), in the
 * browser. The output never leaves the device; it only seals and opens the
 * backup. Needs a passkey made with the prf extension, which most current
 * platform passkeys support.
 */
export async function prfFromPasskey(opts: { rpId?: string; credentialId?: string; salt?: Uint8Array<ArrayBuffer> } = {}): Promise<{ secret: Uint8Array<ArrayBuffer>; credentialId: string; salt: Uint8Array<ArrayBuffer> }> {
  const nav = (globalThis as any).navigator;
  if (!nav?.credentials?.get) throw new Error("passkeys are not available here");
  const salt = opts.salt ?? DEFAULT_PRF_SALT;
  const cred = await nav.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: opts.rpId,
      userVerification: "required",
      allowCredentials: opts.credentialId ? [{ type: "public-key", id: base64urlDecode(opts.credentialId) }] : undefined,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const first = cred?.getClientExtensionResults?.().prf?.results?.first;
  if (!first) throw new Error("prf_not_supported");
  return { secret: new Uint8Array(first), credentialId: base64urlEncode(new Uint8Array(cred.rawId)), salt };
}

function base64urlEncode(b: Uint8Array): string {
  return b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  return unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
}
