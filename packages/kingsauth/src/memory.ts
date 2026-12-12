// An in-memory store for tests and the playground. KingsAuth refuses to use
// it when NODE_ENV is "production"; real apps connect Postgres.
import { maxPage, pageNumber, type Row, type StoreAdapter } from "./store.ts";
import { fieldOf, modelOf } from "./schema.ts";

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || JSON.stringify(a) === JSON.stringify(b);
const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => same(row[k], v));

function check(model: string, where?: Row, allowEmpty = false) {
  const m = modelOf(model);
  if (where) {
    if (Object.keys(where).length === 0 && !allowEmpty) throw new Error("kingsauth: refusing a query with an empty where");
    for (const k of Object.keys(where)) fieldOf(m, k);
  }
  return m;
}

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
  const clean = (m: string, data: Row) => {
    const model = check(m);
    const out: Row = {};
    for (const [k, v] of Object.entries(data)) {
      fieldOf(model, k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  };
  return {
    name: "memory",
    async create(m, data) {
      const row = clean(m, data);
      if (table(m).some((x) => x.id === row.id)) throw new Error(`kingsauth: duplicate id in ${m}`);
      table(m).push(row);
      return { ...row };
    },
    async findOne(m, where) {
      check(m, where);
      const r = table(m).find((x) => matches(x, where));
      return r ? { ...r } : null;
    },
    async update(m, where, data) {
      check(m, where);
      const patch = clean(m, data);
      const hits = table(m).filter((x) => matches(x, where));
      hits.forEach((r) => Object.assign(r, patch));
      return hits[0] ? { ...hits[0] } : null;
    },
    async delete(m, where) {
      check(m, where);
      tables.set(m, table(m).filter((x) => !matches(x, where)));
    },
    async consume(m, where) {
      check(m, where);
      const t = table(m);
      const i = t.findIndex((x) => matches(x, where));
      if (i < 0) return null;
      const [r] = t.splice(i, 1);
      return { ...r };
    },
    async increment(m, id, field, create) {
      const model = check(m);
      if (fieldOf(model, field).type !== "integer") throw new Error(`kingsauth: ${field} is not a number field`);
      const r = table(m).find((x) => x.id === id);
      if (r) {
        r[field] = Number(r[field] ?? 0) + 1;
        return { ...r };
      }
      const row = clean(m, { ...create, id, [field]: 1 });
      table(m).push(row);
      return { ...row };
    },
    async findMany(m, q) {
      const model = check(m, q.where ?? {}, true);
      if (q.before && fieldOf(model, q.before.field).type !== "timestamp") throw new Error(`kingsauth: ${q.before.field} is not a time field`);
      const by = q.orderBy || "id";
      fieldOf(model, by);
      const cmp = (a: unknown, b: unknown) => (a === b ? 0 : a == null ? -1 : b == null ? 1 : (a as any) < (b as any) ? -1 : 1);
      const rows = table(m)
        .filter((x) => matches(x, q.where ?? {}))
        .filter((x) => !q.before || (typeof x[q.before.field] === "number" && (x[q.before.field] as number) < q.before.millis))
        .sort((a, b) => (cmp(a[by], b[by]) || cmp(a.id, b.id)) * (q.desc ? -1 : 1));
      const offset = pageNumber(q.offset ?? 0, 0, Number.MAX_SAFE_INTEGER);
      return rows.slice(offset, offset + pageNumber(q.limit, 1, maxPage)).map((r) => ({ ...r }));
    },
    async count(m, where = {}) {
      check(m, where, true);
      return table(m).filter((x) => matches(x, where)).length;
    },
    async deleteExpired(m, before) {
      return this.deleteBefore(m, "expiresAt", before);
    },
    async deleteBefore(m, field, before) {
      if (fieldOf(check(m), field).type !== "timestamp") throw new Error(`kingsauth: ${field} is not a time field`);
      const t = table(m);
      const keep = t.filter((x) => !(typeof x[field] === "number" && (x[field] as number) < before));
      tables.set(m, keep);
      return t.length - keep.length;
    },
  };
}
