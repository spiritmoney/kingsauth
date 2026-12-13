// The storage contract every database adapter implements, and the SQL
// store that the Postgres adapters share.
import { fieldOf, modelOf, type Field, type Model } from "./schema.ts";

export type Row = Record<string, unknown>;

/**
 * The storage contract. Rows use the engine's field names (camelCase) and
 * carry times as Unix milliseconds. `where` matches on equality; a null
 * value matches an empty field. An empty `where` is refused.
 */
export interface StoreAdapter {
  name: string;
  create(model: string, data: Row): Promise<Row>;
  findOne(model: string, where: Row): Promise<Row | null>;
  /** Updates matching rows and returns the first, or null when none matched. */
  update(model: string, where: Row, data: Row): Promise<Row | null>;
  delete(model: string, where: Row): Promise<void>;
  /** Removes one matching row and returns it. Only one caller can win a race. */
  consume(model: string, where: Row): Promise<Row | null>;
  /** Adds one to `field` of row `id`, creating it from `create` with field = 1. Atomic. */
  increment(model: string, id: string, field: string, create: Row): Promise<Row>;
  /** Removes rows whose expiresAt is before `before` (Unix ms). Returns how many. */
  deleteExpired(model: string, before: number): Promise<number>;
  /** Removes rows whose time field is before `before` (Unix ms). Returns how many. */
  deleteBefore(model: string, field: string, before: number): Promise<number>;
  /** A page of matching rows, in order. Reads only, so an empty `where` lists everything. */
  findMany(model: string, query: Query): Promise<Row[]>;
  /** How many rows match. An empty `where` counts all. */
  count(model: string, where?: Row): Promise<number>;
  /**
   * Raw SQL, for the start-up schema check and the development migration.
   * SQL adapters have it; the memory adapter does not (it has no schema).
   * `connect` hands out one connection for work that needs a transaction
   * or a lock (the pg adapter has it, from its Pool).
   */
  sql?: {
    query(text: string, params?: unknown[]): Promise<Row[]>;
    connect?(): Promise<{ query(text: string, params?: unknown[]): Promise<{ rows: any[] }>; release(): void }>;
  };
}

/** The most rows findMany returns at once. */
export const maxPage = 1000;

export interface Query {
  where?: Row;
  /** Also require this time field to be earlier than millis (Unix ms). */
  before?: { field: string; millis: number };
  /** A field name; ties are broken by id. Defaults to id. */
  orderBy?: string;
  desc?: boolean;
  /** 1 to 1000. */
  limit: number;
  offset?: number;
}

/** Clamps a page size or offset to a safe whole number. */
export function pageNumber(v: unknown, lo: number, hi: number): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : lo;
}

/** Runs one parameterized statement and returns its rows. */
export type Execute = (text: string, params: unknown[]) => Promise<Row[]>;

const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;

const cast: Record<Field["type"], string> = {
  string: "text",
  boolean: "boolean",
  integer: "integer",
  bigint: "bigint",
  timestamp: "timestamptz",
  json: "jsonb",
};

function toDb(fd: Field, v: unknown): unknown {
  if (v === undefined || v === null) return null;
  switch (fd.type) {
    case "timestamp":
      if (typeof v !== "number") throw new Error(`kingsauth: ${fd.column} must be a time in Unix milliseconds`);
      return new Date(v).toISOString();
    case "json":
      return typeof v === "string" ? v : JSON.stringify(v);
    case "boolean":
      return Boolean(v);
    case "integer":
    case "bigint":
      return Math.trunc(Number(v));
    default:
      return String(v);
  }
}

function fromDb(fd: Field, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  switch (fd.type) {
    case "timestamp":
      return v instanceof Date ? v.getTime() : new Date(String(v)).getTime();
    case "json":
      return typeof v === "string" ? v : JSON.stringify(v);
    case "integer":
    case "bigint":
      return Number(v);
    case "boolean":
      return v === true || v === "t" || v === "true";
    default:
      return v;
  }
}

function decode(m: Model, r: Row): Row {
  const out: Row = {};
  for (const [name, fd] of Object.entries(m.fields)) {
    if (fd.column in r) out[name] = fromDb(fd, r[fd.column]);
  }
  return out;
}

/** Builds the WHERE clause, pushing values onto params. */
function whereSQL(m: Model, where: Row, params: unknown[], allowEmpty = false): string {
  const keys = Object.keys(where);
  if (keys.length === 0) {
    if (allowEmpty) return "TRUE";
    throw new Error("kingsauth: refusing a query with an empty where");
  }
  return keys.map((k) => {
    const fd = fieldOf(m, k);
    const v = where[k];
    if (v === null || v === undefined) return `${quote(fd.column)} IS NULL`;
    params.push(toDb(fd, v));
    return `${quote(fd.column)} = $${params.length}::${cast[fd.type]}`;
  }).join(" AND ");
}

function columnsAndValues(m: Model, data: Row, params: unknown[]) {
  const cols: string[] = [];
  const vals: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    const fd = fieldOf(m, k);
    params.push(toDb(fd, v));
    cols.push(quote(fd.column));
    vals.push(`$${params.length}::${cast[fd.type]}`);
  }
  return { cols, vals };
}

/**
 * The SQL store. Every value is sent as a parameter; table and column names
 * come only from the schema, never from input. Writes are wrapped in a
 * SELECT so every driver returns their rows the same way.
 */
export function sqlStore(name: string, exec: Execute, connect?: NonNullable<StoreAdapter["sql"]>["connect"]): StoreAdapter {
  const store: StoreAdapter = {
    name,
    sql: { query: (text, params = []) => exec(text, params), connect },
    async create(model, data) {
      const m = modelOf(model);
      const params: unknown[] = [];
      const { cols, vals } = columnsAndValues(m, data, params);
      const rows = await exec(
        `WITH r AS (INSERT INTO ${quote(m.table)} (${cols.join(", ")}) VALUES (${vals.join(", ")}) RETURNING *) SELECT * FROM r`,
        params,
      );
      return decode(m, rows[0]);
    },

    async findOne(model, where) {
      const m = modelOf(model);
      const params: unknown[] = [];
      const rows = await exec(`SELECT * FROM ${quote(m.table)} WHERE ${whereSQL(m, where, params)} LIMIT 1`, params);
      return rows[0] ? decode(m, rows[0]) : null;
    },

    async update(model, where, data) {
      const m = modelOf(model);
      const params: unknown[] = [];
      const { cols, vals } = columnsAndValues(m, data, params);
      if (cols.length === 0) return store.findOne(model, where);
      const set = cols.map((c, i) => `${c} = ${vals[i]}`).join(", ");
      const rows = await exec(
        `WITH r AS (UPDATE ${quote(m.table)} SET ${set} WHERE ${whereSQL(m, where, params)} RETURNING *) SELECT * FROM r LIMIT 1`,
        params,
      );
      return rows[0] ? decode(m, rows[0]) : null;
    },

    async delete(model, where) {
      const m = modelOf(model);
      const params: unknown[] = [];
      await exec(
        `WITH r AS (DELETE FROM ${quote(m.table)} WHERE ${whereSQL(m, where, params)} RETURNING 1) SELECT count(*)::int AS n FROM r`,
        params,
      );
    },

    async consume(model, where) {
      const m = modelOf(model);
      const params: unknown[] = [];
      const t = quote(m.table);
      const rows = await exec(
        `WITH r AS (DELETE FROM ${t} WHERE "id" = (SELECT "id" FROM ${t} WHERE ${whereSQL(m, where, params)} LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *) SELECT * FROM r`,
        params,
      );
      return rows[0] ? decode(m, rows[0]) : null;
    },

    async increment(model, id, field, create) {
      const m = modelOf(model);
      const fd = fieldOf(m, field);
      if (fd.type !== "integer") throw new Error(`kingsauth: ${field} is not a number field`);
      const params: unknown[] = [];
      const { cols, vals } = columnsAndValues(m, { ...create, id, [field]: 1 }, params);
      const t = quote(m.table);
      const c = quote(fd.column);
      const rows = await exec(
        `WITH r AS (INSERT INTO ${t} (${cols.join(", ")}) VALUES (${vals.join(", ")}) ` +
          `ON CONFLICT ("id") DO UPDATE SET ${c} = ${t}.${c} + 1 RETURNING *) SELECT * FROM r`,
        params,
      );
      return decode(m, rows[0]);
    },

    async findMany(model, q) {
      const m = modelOf(model);
      const params: unknown[] = [];
      let cond = whereSQL(m, q.where ?? {}, params, true);
      if (q.before) {
        const fd = fieldOf(m, q.before.field);
        if (fd.type !== "timestamp") throw new Error(`kingsauth: ${q.before.field} is not a time field`);
        params.push(toDb(fd, Number(q.before.millis)));
        cond += ` AND ${quote(fd.column)} < $${params.length}::timestamptz`;
      }
      const dir = q.desc ? "DESC" : "ASC";
      const order = q.orderBy && q.orderBy !== "id"
        ? `${quote(fieldOf(m, q.orderBy).column)} ${dir}, "id" ${dir}`
        : `"id" ${dir}`;
      params.push(pageNumber(q.limit, 1, maxPage), pageNumber(q.offset ?? 0, 0, Number.MAX_SAFE_INTEGER));
      const rows = await exec(
        `SELECT * FROM ${quote(m.table)} WHERE ${cond} ORDER BY ${order} LIMIT $${params.length - 1}::int OFFSET $${params.length}::bigint`,
        params,
      );
      return rows.map((r) => decode(m, r));
    },

    async count(model, where = {}) {
      const m = modelOf(model);
      const params: unknown[] = [];
      const rows = await exec(`SELECT count(*)::int AS n FROM ${quote(m.table)} WHERE ${whereSQL(m, where, params, true)}`, params);
      return Number(rows[0]?.n ?? 0);
    },

    async deleteExpired(model, before) {
      return store.deleteBefore(model, "expiresAt", before);
    },

    async deleteBefore(model, field, before) {
      const m = modelOf(model);
      const fd = fieldOf(m, field);
      if (fd.type !== "timestamp") throw new Error(`kingsauth: ${field} is not a time field`);
      const rows = await exec(
        `WITH r AS (DELETE FROM ${quote(m.table)} WHERE ${quote(fd.column)} < $1::timestamptz RETURNING 1) SELECT count(*)::int AS n FROM r`,
        [toDb(fd, before)],
      );
      return Number(rows[0]?.n ?? 0);
    },
  };
  return store;
}
