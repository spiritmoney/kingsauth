# Prisma

Use your Prisma client with KingsAuth. KingsAuth's tables live in your own Prisma schema, so you can see them next to yours.

```ts
prismaAdapter(prisma)
```

## What you'll build

An app where KingsAuth keeps its tables in your database through Prisma, next to your own tables.

## Before you start

- A working app ([Quickstart](setup.md)).
- A Postgres database and Prisma already set up in your app.

## Steps

1. Pass your client to KingsAuth in the auth file.

   ```ts
   import { prismaAdapter } from "kingsauth/adapters";

   database: prismaAdapter(prisma),
   ```

2. Create the tables. Either let KingsAuth do it:

   ```sh
   npx kingsauth migrate
   ```

   Or print them for your own tool, if you manage your schema yourself:

   ```sh
   npx kingsauth generate --orm prisma --out prisma/kingsauth.prisma
   ```

   The printed tables match KingsAuth's own migrations exactly, so the two never disagree.

## Test it

```sh
npx kingsauth doctor
```

The `database` and `migrations` checks should pass.

## Behind the scenes

KingsAuth talks to your database through one small contract, called an adapter. Every adapter passes the same test suite and uses parameterized queries only, so user input never becomes part of a query. With Prisma, copy the printed models into your schema, then run your usual Prisma migration.

## Next steps

- [Postgres](postgres.md): the plain adapter and connection tips.
- [Going live checklist](going-live.md): before you launch.
- [CLI](cli.md#generate): every `generate` flag.
