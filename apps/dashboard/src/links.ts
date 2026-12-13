// Which wallet service project belongs to which team (a KingsAuth
// organization), and which developer the service knows it under.

export interface Link {
  projectId: string;
  orgId: string;
  /** The developer id the service holds the project under ("kd_..."). */
  developer: string;
  createdBy: string;
  createdAt: number;
}

export interface Links {
  put(link: Link): Promise<void>;
  get(projectId: string): Promise<Link | null>;
  byOrgs(orgIds: string[]): Promise<Link[]>;
  delete(projectId: string): Promise<void>;
}

export function memoryLinks(): Links {
  const all = new Map<string, Link>();
  return {
    async put(l) { all.set(l.projectId, { ...l }); },
    async get(id) { const l = all.get(id); return l ? { ...l } : null; },
    async byOrgs(orgIds) { return [...all.values()].filter((l) => orgIds.includes(l.orgId)).map((l) => ({ ...l })); },
    async delete(id) { all.delete(id); },
  };
}

interface Queryable { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> }

export const linksSQL = `
CREATE TABLE IF NOT EXISTS dashboard_project (
  project_id text PRIMARY KEY,
  org_id     text NOT NULL,
  developer  text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dashboard_project_org_idx ON dashboard_project (org_id);
`;

const fromRow = (r: any): Link => ({
  projectId: r.project_id, orgId: r.org_id, developer: r.developer, createdBy: r.created_by, createdAt: new Date(r.created_at).getTime(),
});

export function pgLinks(pool: Queryable): Links {
  return {
    async put(l) {
      await pool.query(
        `INSERT INTO dashboard_project (project_id, org_id, developer, created_by, created_at) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
         ON CONFLICT (project_id) DO UPDATE SET org_id = EXCLUDED.org_id`,
        [l.projectId, l.orgId, l.developer, l.createdBy, l.createdAt]);
    },
    async get(id) {
      const r = await pool.query(`SELECT * FROM dashboard_project WHERE project_id = $1`, [id]);
      return r.rows[0] ? fromRow(r.rows[0]) : null;
    },
    async byOrgs(orgIds) {
      if (!orgIds.length) return [];
      const r = await pool.query(`SELECT * FROM dashboard_project WHERE org_id = ANY($1::text[]) ORDER BY created_at`, [orgIds]);
      return r.rows.map(fromRow);
    },
    async delete(id) { await pool.query(`DELETE FROM dashboard_project WHERE project_id = $1`, [id]); },
  };
}
