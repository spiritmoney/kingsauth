// An in-memory store for tests and the playground. KingsAuth refuses to use
// it when NODE_ENV is "production"; real apps connect Postgres.
import type { Row, StoreAdapter } from "./index.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => same(row[k], v));

export function memoryAdapter(): StoreAdapter {
  if (process.env.NODE_ENV === "production") {
    throw new Error("kingsauth: memoryAdapter is for tests only. Connect Postgres for production.");
  }
  const tables = new Map<string, Row[]>();
  const table = (m: string) => {
    let t = tables.get(m);
    if (!t) tables.set(m, (t = []));
    return t;
  };
  return {
    name: "memory",
    async create(m, data) { const row = { ...data }; table(m).push(row); return { ...row }; },
    async findOne(m, where) { const r = table(m).find((x) => matches(x, where)); return r ? { ...r } : null; },
    async update(m, where, data) {
      const r = table(m).find((x) => matches(x, where));
      if (!r) return null;
      Object.assign(r, data);
      return { ...r };
    },
    async delete(m, where) { tables.set(m, table(m).filter((x) => !matches(x, where))); },
  };
}
