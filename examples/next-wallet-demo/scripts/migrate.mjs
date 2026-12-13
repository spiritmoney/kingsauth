#!/usr/bin/env node
// The deploy step. In production KingsAuth never changes the database by itself: it refuses to
// start when the tables are behind. `npm run build` runs this first, so every deploy brings the
// tables up to date before the new version starts. Without DATABASE_URL (a build with no
// database, such as a test build) it says so and does nothing.
import pg from "pg";
import { migrate } from "kingsauth";

if (!process.env.DATABASE_URL) {
  console.log("migrate: DATABASE_URL is not set, so no migration was run. Set it where you deploy.");
  process.exit(0);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();
try {
  const done = await migrate(client);
  console.log(done.length ? `migrate: applied ${done.map((m) => `${m.version}_${m.name}`).join(", ")}` : "migrate: the database is up to date");
} finally {
  client.release();
  await pool.end();
}
