# TypeORM

Use your TypeORM data source with KingsAuth.

```ts
typeormAdapter(dataSource)
```

## What you'll build

An app where KingsAuth keeps its tables in your database through TypeORM, next to your own tables.

## Before you start

- A working app ([Quickstart](setup.md)).
- A Postgres database and TypeORM already set up in your app.

## Steps

1. Pass your client to KingsAuth in the auth file.

   ```ts
   import { typeormAdapter } from "kingsauth/adapters";

   database: typeormAdapter(dataSource),
   ```

2. Create the tables. Either let KingsAuth do it:

   ```sh
   npx kingsauth migrate
   ```

   Or print them for your own tool, if you manage your schema yourself:

   ```sh
   npx kingsauth generate --orm typeorm --out src/kingsauth-entities.ts
   ```

   The printed tables match KingsAuth's own migrations exactly, so the two never disagree.

## Test it

```sh
npx kingsauth doctor
```

The `database` and `migrations` checks should pass.

## Behind the scenes

KingsAuth talks to your database through one small contract, called an adapter. Every adapter passes the same test suite and uses parameterized queries only, so user input never becomes part of a query. The data source must be initialized before KingsAuth uses it.

## Next steps

- [Postgres](postgres.md): the plain adapter and connection tips.
- [Going live checklist](going-live.md): before you launch.
- [CLI](cli.md#generate): every `generate` flag.
