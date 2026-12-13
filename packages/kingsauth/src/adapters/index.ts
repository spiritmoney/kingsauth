// Database adapters. Each one runs KingsAuth's parameterized SQL through
// the connection your app already has, so there is one pool, one set of
// credentials and one place to configure them. All of them pass the same
// adapter test suite (test/adapters.test.ts).
//
//   import { pgAdapter } from "kingsauth/adapters";
//   database: pgAdapter(new Pool({ connectionString: process.env.DATABASE_URL }))
import { sqlStore, type Execute, type Row, type StoreAdapter } from "../store.ts";

export type { StoreAdapter, Row } from "../store.ts";
export { memoryAdapter } from "../memory.ts";

/** Anything with node-postgres's query(text, params): a Pool, Client or PoolClient. */
export interface PgQueryable {
  query(text: string, params: unknown[]): Promise<{ rows: Row[] }>;
  /** A Pool has it. It lets KingsAuth migrate in development on one connection. */
  connect?(): Promise<{ query(text: string, params?: unknown[]): Promise<{ rows: any[] }>; release(): void }>;
}

/** node-postgres (`pg`). Pass a Pool. */
export function pgAdapter(pool: PgQueryable): StoreAdapter {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("kingsauth: pgAdapter needs a pg Pool, for example new Pool({ connectionString: process.env.DATABASE_URL }).");
  }
  return sqlStore("pg", async (text, params) => (await pool.query(text, params)).rows, typeof pool.connect === "function" ? () => pool.connect!() : undefined);
}

/** Prisma Client. Pass your PrismaClient instance. */
export interface PrismaLike {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

export function prismaAdapter(prisma: PrismaLike): StoreAdapter {
  if (!prisma || typeof prisma.$queryRawUnsafe !== "function") {
    throw new Error("kingsauth: prismaAdapter needs your PrismaClient instance.");
  }
  // $queryRawUnsafe still sends values as bind parameters ($1, $2, ...);
  // only the statement text, which KingsAuth builds from its schema, is raw.
  return sqlStore("prisma", (text, params) => prisma.$queryRawUnsafe<Row[]>(text, ...params));
}

/** Drizzle ORM on node-postgres or postgres.js. Pass your `db`. */
export interface DrizzleLike {
  $client: PgQueryable | { unsafe(query: string, params: unknown[]): Promise<Row[]> };
}

export function drizzleAdapter(db: DrizzleLike): StoreAdapter {
  const client = db?.$client as any;
  let exec: Execute;
  if (client && typeof client.query === "function") {
    exec = async (text, params) => (await client.query(text, params)).rows;
  } else if (client && typeof client.unsafe === "function") {
    exec = async (text, params) => [...(await client.unsafe(text, params))];
  } else {
    throw new Error("kingsauth: drizzleAdapter supports Drizzle on node-postgres or postgres.js. Pass the `db` returned by drizzle().");
  }
  return sqlStore("drizzle", exec);
}

/** TypeORM. Pass your initialized DataSource. */
export interface TypeORMLike {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

export function typeormAdapter(dataSource: TypeORMLike): StoreAdapter {
  if (!dataSource || typeof dataSource.query !== "function") {
    throw new Error("kingsauth: typeormAdapter needs your initialized DataSource.");
  }
  // Every KingsAuth statement is a SELECT (writes are wrapped in one), so
  // TypeORM always answers with a plain array of rows.
  return sqlStore("typeorm", async (text, params) => (await dataSource.query(text, params)) as Row[]);
}
