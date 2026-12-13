# Installation

KingsAuth is an npm package you add to your app's server. You need Node 22.6 or later and a Postgres database, which is a common kind of database you can run yourself or rent. A free one from any hosting provider works, or run one on your computer. You will paste its connection address into the Quickstart.

```sh
npm install kingsauth pg
```

## Before you start

- **Node 22.6 or later.** Check with `node --version`.
- **A Postgres database.** KingsAuth keeps user data in your Postgres and will not start without one. A free database from any provider works, or run one on your computer.
- **A server.** KingsAuth needs code that runs on a server, such as Node, Next.js or Express. A site made only of static pages cannot use it.

## Get a Postgres database

You can skip this if you already have one. Two easy ways:

- **Rent one.** Many hosting companies offer a small Postgres database for free or a few dollars a month. Create one and copy its connection address.
- **Run one on your computer** (needs Docker):

  ```sh
  docker run -d --name kingsauth-db -p 5432:5432 -e POSTGRES_PASSWORD=pw postgres
  ```

A connection address looks like `postgres://USER:PASSWORD@HOST:5432/DATABASE`. For the Docker command above it is `postgres://postgres:pw@localhost:5432/postgres`. You will paste it into your `.env` file as `DATABASE_URL` in the Quickstart.

## Steps

1. Add the package. Use your own package manager.

   ```sh tab="npm"
   npm install kingsauth pg
   ```

   ```sh tab="pnpm"
   pnpm add kingsauth pg
   ```

   ```sh tab="yarn"
   yarn add kingsauth pg
   ```

2. Add the optional extras only if you need them.

   ```sh
   npm install @kingsauth/enterprise
   ```

   The enterprise add-on holds company sign-in (SAML), user syncing (SCIM), sign-in for your other apps, log drains and security watch. Install it only if you use one of them. [Packages](packages.md) explains the split.

3. Set up your app with `npx kingsauth init`. The [Quickstart](setup.md) shows what it does.

## Test it

```sh
npx kingsauth doctor
```

Run `doctor` after the Quickstart. It checks your secret, your database and your settings. It prints what is wrong and how to fix it.

## Behind the scenes

The package carries a prebuilt piece of code that runs inside Node, so you need no compiler. It does the security work: checking passwords, sessions and tokens. Your server loads it from `node_modules`, so there is nothing else to install and no service to run. The package is under 15 MB.

## Next steps

- [Quickstart](setup.md): from an empty app to a working sign-in.
- [Postgres](postgres.md): connect your database.
- [Packages](packages.md): the core package and the enterprise add-on.
