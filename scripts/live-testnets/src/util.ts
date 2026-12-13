// Small helpers: waiting, timing, and never printing a secret.

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, fn: () => Promise<T | undefined | false>, timeoutMs = 120_000, everyMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(everyMs);
  }
}

/**
 * Takes every secret out of a message: the funder key, and each provider
 * address in full and by its path or query (which is where API keys sit).
 */
export function scrubber(secrets: (string | undefined)[]): (text: string) => string {
  const bits = new Set<string>();
  for (const s of secrets) {
    if (!s || s.length < 6) continue;
    bits.add(s);
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(s)) { bits.add(s.replace(/^0x/, "")); bits.add("0x" + s.replace(/^0x/, "")); }
    try {
      const u = new URL(s);
      if (u.pathname.length > 1) bits.add(u.pathname);
      if (u.search) bits.add(u.search);
      for (const part of u.pathname.split("/")) if (part.length >= 12) bits.add(part);
      for (const v of u.searchParams.values()) if (v.length >= 8) bits.add(v);
      if (u.password) bits.add(u.password);
      if (u.username.length >= 8) bits.add(u.username);
    } catch { /* not a URL */ }
  }
  const list = [...bits].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text);
    for (const b of list) out = out.split(b).join("[hidden]");
    return out;
  };
}

export const short = (hex: string) => (hex.length > 14 ? `${hex.slice(0, 8)}...${hex.slice(-6)}` : hex);
