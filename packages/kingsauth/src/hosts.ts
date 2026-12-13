// Native pieces the engine borrows from the host: outbound HTTP and
// signature checks. Both stay outside WebAssembly so the engine does no I/O
// of its own.
import { X509Certificate, verify, constants } from "node:crypto";

const MAX_BODY = 1_000_000;
const TIMEOUT_MS = 10_000;

/** Makes one outbound call for the engine. Redirects are not followed. */
export async function httpRequest(requestJSON: string): Promise<string> {
  const r = JSON.parse(requestJSON) as { method: string; url: string; headers?: Record<string, string>; body?: string };
  const res = await fetch(r.url, {
    method: r.method,
    headers: r.headers,
    body: r.method === "GET" || r.method === "HEAD" || !r.body ? undefined : r.body,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (text.length > MAX_BODY) throw new Error("the response was larger than 1 MB");
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return JSON.stringify({ status: res.status, headers, body: text });
}

/** Checks an RS256 signature against a PEM certificate's public key. */
export async function verifySignature(alg: string, certPEM: string, messageB64: string, signatureB64: string): Promise<boolean> {
  if (alg !== "RS256") throw new Error(`unsupported signature algorithm ${alg}`);
  const key = new X509Certificate(certPEM).publicKey;
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error("the certificate does not hold an RSA key of at least 2048 bits");
  }
  return verify(
    "sha256",
    Buffer.from(messageB64, "base64url"),
    { key, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(signatureB64, "base64url"),
  );
}
