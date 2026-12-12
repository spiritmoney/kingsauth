// Where the client keeps the device piece of each wallet key.

export interface WalletStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Keeps device shares in memory only: for tests and scripts. */
export function memoryStorage(): WalletStorage {
  const m = new Map<string, string>();
  return {
    async get(k) { return m.get(k) ?? null; },
    async set(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}

/**
 * Keeps device shares in the browser's IndexedDB, encrypted with an
 * AES-GCM key that the browser marks non-extractable: page scripts can use
 * it but cannot read it out.
 */
export function indexedDBStorage(name = "kingsauth-wallet"): WalletStorage {
  const idb = (globalThis as any).indexedDB;
  if (!idb) throw new Error("kingsauth: IndexedDB is not available here. Pass `storage` to createClient.");
  let db: Promise<any> | undefined;
  const open = () => (db ??= new Promise((resolve, reject) => {
    const req = idb.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("keys");
      req.result.createObjectStore("shares");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const tx = async <T>(store: string, mode: "readonly" | "readwrite", fn: (s: any) => any): Promise<T> => {
    const d = await open();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r?.result);
      t.onerror = () => reject(t.error);
    });
  };
  let key: Promise<CryptoKey> | undefined;
  const wrapKey = () => (key ??= (async () => {
    const existing = await tx<CryptoKey | undefined>("keys", "readonly", (s) => s.get("wrap"));
    if (existing) return existing;
    const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await tx("keys", "readwrite", (s) => s.put(made, "wrap"));
    return made;
  })());
  const enc = new TextEncoder();
  return {
    async get(k) {
      const rec = await tx<{ iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer } | undefined>("shares", "readonly", (s) => s.get(k));
      if (!rec) return null;
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv, additionalData: enc.encode(k) }, await wrapKey(), rec.ct);
      return new TextDecoder().decode(plain);
    },
    async set(k, v) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(k) }, await wrapKey(), enc.encode(v));
      await tx("shares", "readwrite", (s) => s.put({ iv, ct }, k));
    },
    async delete(k) {
      await tx("shares", "readwrite", (s) => s.delete(k));
    },
  };
}
