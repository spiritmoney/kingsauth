# Drizzle

Use your Drizzle database with KingsAuth. It works with node-postgres and postgres.js.

```ts
drizzleAdapter(db)
```

## What you'll build

An app where KingsAuth keeps its tables in your database through Drizzle, next to your own tables.

## Before you start

- A working app ([Quickstart](setup.md)).
- A Postgres database and Drizzle already set up in your app.

## Steps

1. Pass your client to KingsAuth in the auth file.

   ```ts
   import { drizzleAdapter } from "kingsauth/adapters";

   database: drizzleAdapter(db),
   ```

2. Create the tables. Either let KingsAuth do it:

   ```sh
   npx kingsauth migrate
   ```

   Or print them for your own tool, if you manage your schema yourself:

   ```sh
   npx kingsauth generate --orm drizzle --out src/kingsauth-schema.ts
   ```

   The printed tables match KingsAuth's own migrations exactly, so the two never disagree.

## Test it

```sh
npx kingsauth doctor
```

The `database` and `migrations` checks should pass.

## Behind the scenes

KingsAuth talks to your database through one small contract, called an adapter. Every adapter passes the same test suite and uses parameterized queries only, so user input never becomes part of a query. With Drizzle, add the printed schema to your project and generate your migration as usual.

## Next steps

- [Postgres](postgres.md): the plain adapter and connection tips.
- [Going live checklist](going-live.md): before you launch.
- [CLI](cli.md#generate): every `generate` flag.
