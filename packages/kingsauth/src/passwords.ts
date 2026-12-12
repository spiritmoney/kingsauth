// Native password hashing for the Node host.
//
// argon2id (RFC 9106, OWASP settings: 19 MiB, 2 passes, 1 lane) where the
// runtime has it built in; otherwise scrypt at OWASP's minimum (N=2^17, r=8,
// p=1). Both run on libuv's thread pool, so they never block the event loop.
// Hashes name their algorithm and settings, and a stored hash with weaker
// settings is upgraded after the next successful sign-in.
import * as crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const argon2 = (crypto as any).argon2 ? promisify((crypto as any).argon2) : undefined;

const ARGON = { memory: 19456, passes: 2, parallelism: 1 };
const SCRYPT = { N: 131072, r: 8, p: 1 };
const KEYLEN = 32;
const b64 = (b: Buffer) => b.toString("base64").replace(/=+$/, "");

export const passwordAlgorithm = argon2 ? "argon2id" : "scrypt";

async function argonKey(pw: string, salt: Buffer, s: typeof ARGON): Promise<Buffer> {
  return argon2!("argon2id", { message: pw, nonce: salt, ...s, tagLength: KEYLEN });
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  if (argon2) {
    const key = await argonKey(pw, salt, ARGON);
    return `$argon2id$v=19$m=${ARGON.memory},t=${ARGON.passes},p=${ARGON.parallelism}$${b64(salt)}$${b64(key)}`;
  }
  const key = await scrypt(pw, salt, KEYLEN, { ...SCRYPT, maxmem: 256 * 1024 * 1024 });
  return `$scrypt$n=${SCRYPT.N},r=${SCRYPT.r},p=${SCRYPT.p}$${b64(salt)}$${b64(key)}`;
}

export async function verifyPassword(stored: string, pw: string): Promise<{ match: boolean; needsRehash: boolean }> {
  const parts = stored.split("$");
  const none = { match: false, needsRehash: false };
  try {
    if (parts[1] === "argon2id" && argon2 && parts.length === 6) {
      const p = Object.fromEntries(parts[3].split(",").map((kv) => kv.split("=")));
      const s = { memory: +p.m, passes: +p.t, parallelism: +p.p };
      const want = Buffer.from(parts[5], "base64");
      const got = await argonKey(pw, Buffer.from(parts[4], "base64"), s);
      const match = got.length === want.length && crypto.timingSafeEqual(got, want);
      return { match, needsRehash: match && (s.memory < ARGON.memory || s.passes < ARGON.passes) };
    }
    if (parts[1] === "scrypt" && parts.length === 5) {
      const p = Object.fromEntries(parts[2].split(",").map((kv) => kv.split("=")));
      const want = Buffer.from(parts[4], "base64");
      const got = await scrypt(pw, Buffer.from(parts[3], "base64"), want.length,
        { N: +p.n, r: +p.r, p: +p.p, maxmem: 256 * 1024 * 1024 });
      const match = got.length === want.length && crypto.timingSafeEqual(got, want);
      // Move to argon2id once the runtime supports it.
      return { match, needsRehash: match && (!!argon2 || +p.n < SCRYPT.N) };
    }
  } catch {
    return none;
  }
  return none;
}
