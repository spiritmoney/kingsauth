// A small document store: rows are JSON objects kept by table name and id.
// Postgres in production (one `doc` table, see migrations/0001_doc.sql), memory
// for tests. Equality filters only, which is all the service needs.

export type Row = Record<string, string | number | boolean | null>;
export type Where = Record<string, string | number | boolean>;

export interface Store {
  get(table: string, id: string): Promise<Row | null>;
  put(table: string, id: string, row: Row): Promise<void>;
  /** Inserts only if the id is new. True when it inserted. */
  insertOnce(table: string, id: string, row: Row): Promise<boolean>;
  /** Changes some fields of an existing row. False when there is no such row. */
  patch(table: string, id: string, fields: Row): Promise<boolean>;
  delete(table: string, id: string): Promise<void>;
  find(table: string, where: Where, limit?: number): Promise<(Row & { id: string })[]>;
  count(table: string, where: Where): Promise<number>;
  ping(): Promise<void>;
}

export function memoryStore(): Store {
  const tables = new Map<string, Map<string, Row>>();
  const t = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;
  const match = (r: Row, w: Where) => Object.entries(w).every(([k, v]) => r[k] === v);
  return {
    async get(table, id) { const r = t(table).get(id); return r ? { ...r } : null; },
    async put(table, id, row) { t(table).set(id, { ...row }); },
    async insertOnce(table, id, row) { if (t(table).has(id)) return false; t(table).set(id, { ...row }); return true; },
    async patch(table, id, fields) { const r = t(table).get(id); if (!r) return false; Object.assign(r, fields); return true; },
    async delete(table, id) { t(table).delete(id); },
    async find(table, where, limit = 1000) {
      return [...t(table)].filter(([, r]) => match(r, where)).slice(0, limit).map(([id, r]) => ({ ...r, id }));
    },
    async count(table, where) { return [...t(table).values()].filter((r) => match(r, where)).length; },
    async ping() {},
  };
}

interface Queryable { query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }> }

export function pgStore(pool: Queryable): Store {
  return {
    async get(table, id) {
      const r = await pool.query(`SELECT data FROM doc WHERE kind = $1 AND id = $2`, [table, id]);
      return r.rows[0]?.data ?? null;
    },
    async put(table, id, row) {
      await pool.query(`INSERT INTO doc (kind, id, data) VALUES ($1, $2, $3) ON CONFLICT (kind, id) DO UPDATE SET data = EXCLUDED.data`, [table, id, row]);
    },
    async insertOnce(table, id, row) {
      const r = await pool.query(`INSERT INTO doc (kind, id, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [table, id, row]);
      return (r.rowCount ?? 0) > 0;
    },
    async patch(table, id, fields) {
      const r = await pool.query(`UPDATE doc SET data = data || $3::jsonb WHERE kind = $1 AND id = $2`, [table, id, fields]);
      return (r.rowCount ?? 0) > 0;
    },
    async delete(table, id) { await pool.query(`DELETE FROM doc WHERE kind = $1 AND id = $2`, [table, id]); },
    async find(table, where, limit = 1000) {
      const r = await pool.query(`SELECT id, data FROM doc WHERE kind = $1 AND data @> $2::jsonb ORDER BY id LIMIT $3`, [table, where, limit]);
      return r.rows.map((x) => ({ ...x.data, id: x.id }));
    },
    async count(table, where) {
      const r = await pool.query(`SELECT count(*)::int AS n FROM doc WHERE kind = $1 AND data @> $2::jsonb`, [table, where]);
      return r.rows[0].n;
    },
    async ping() { await pool.query("SELECT 1"); },
  };
}
