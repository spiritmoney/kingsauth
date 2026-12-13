# Postgres

KingsAuth keeps user data in your own Postgres database. It will not start without one. The plain adapter uses `pg`, the standard Node driver.

```ts
database: pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL })),
```

## What you'll build

A KingsAuth app connected to Postgres, with its tables created and checked.

## Before you start

A Postgres database you can reach, and its address. It looks like `postgres://user:password@host:5432/dbname`. Free hosted databases work, and so does one on your own computer.

## Steps

1. Put the address in your environment, usually a `.env` file that your framework reads. The `kingsauth` commands do not read that file: pass `--db-url`, or run them with `node --env-file=.env` ([No env files](cli.md#no-env-files)).

   ```sh
   DATABASE_URL=postgres://user:password@localhost:5432/myapp
   ```

2. Connect it in your auth file.

   ```ts
   import { pgAdapter } from "kingsauth/adapters";
   import pg from "pg";

   database: pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL })),
   ```

3. Create the tables.

   ```sh
   npx kingsauth migrate
   ```

## Test it

```sh
npx kingsauth doctor
```

## Behind the scenes

Migrations are plain SQL files in `node_modules/kingsauth/migrations`. Each runs in its own transaction and is recorded with a checksum, so a changed file is refused. Two servers starting together are safe: a lock lets one migrate at a time. On serverless platforms, keep the pool small, such as `max: 3`, because each function opens its own.

## Next steps

- [Prisma](prisma.md), [Drizzle](drizzle.md) or [TypeORM](typeorm.md): use your own client instead.
- [Going live checklist](going-live.md): before you launch.
- [CLI](cli.md#migrate): every `migrate` flag.
