// `kingsauth migrate`: applies KingsAuth's SQL migrations.
import { listMigrations, migrate, migrationStatus } from "../migrate.ts";
import { databaseURL, redactURL, UsageError, withClient, type Ctx } from "./util.ts";

export async function migrateCommand(ctx: Ctx, opts: { dbUrl?: string; dryRun?: boolean; print?: boolean }) {
  if (opts.print) {
    for (const m of listMigrations()) ctx.out(`-- ${m.version}_${m.name}.sql\n${m.sql}`);
    return 0;
  }
  const url = databaseURL(ctx, opts.dbUrl);
  if (!url) {
    throw new UsageError("No database to migrate. Pass --db-url postgres://... or set DATABASE_URL in the environment of this command.");
  }
  return withClient(ctx, url, async (client) => {
    if (opts.dryRun) {
      const s = await migrationStatus(client);
      if (s.changed.length) ctx.out(`Changed after being applied: ${s.changed.join(", ")}`);
      if (!s.pending.length) ctx.out(`Up to date (${s.applied.length} applied) on ${redactURL(url)}.`);
      for (const m of s.pending) ctx.out(`Would apply ${m.version}_${m.name}`);
      return s.changed.length ? 1 : 0;
    }
    const done = await migrate(client);
    if (!done.length) ctx.out(`Already up to date on ${redactURL(url)}.`);
    for (const m of done) ctx.out(`Applied ${m.version}_${m.name}`);
    return 0;
  });
}
