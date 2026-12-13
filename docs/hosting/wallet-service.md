# Host the wallet service

Run the wallet service on a machine you control: with Docker on one machine, or on Fly.io, Railway or Render in a European region. The service is a small program with a Postgres database. It counts transactions, keeps plans, and signs the entitlements (the signed notes that turn Pro features on). It never holds keys or funds.

Most apps never need this page. The hosted service already runs for you. Read on only if you operate the service yourself. The day-to-day work (kill switches, billing, what to do when something looks wrong) is in the [runbook](../wallet-service/runbook.md).

```sh
cd services/wallet
cp .env.example .env     # fill in every line, see "Make the secrets"
docker compose up -d --build
curl http://localhost:8080/ready
```

The last command prints `{"ready":true}` when the service is up and can reach its database.

## What you will build

A running wallet service that:

- starts only when every secret is set, and tells you which one is missing if not;
- sets up its own database tables when it starts;
- answers `/live` (the program is running), `/ready` (it can serve requests) and `/health` (details for a status page);
- writes one JSON log line per request, with no secrets in it;
- finishes the requests it is working on before it stops.

## Before you start

- Docker, if you use Docker. The other guides need an account with that host and its command line tool.
- An HTTPS mail service that accepts a JSON POST. The service sends sign-in codes through it. Any transactional email provider with an HTTP API works.
- Ten minutes.

## Make the secrets

The service refuses to start in production without these, and lists every missing one at once.

1. Make the key that signs entitlements. It prints a seed (a private value) and the matching public key.

   ```sh
   node services/wallet/scripts/entitlement-key.ts k1
   ```

   Keep `ENTITLEMENT_SEED` in your host's secret store. Nothing else keeps it. The `KINGSAUTH_ENTITLEMENT_KEYS` line is the public half, which goes into the package build (see the [runbook](../wallet-service/runbook.md#the-signing-key)).

2. Make random values for the other secrets. Run this once for each of `ADMIN_TOKEN`, `DASHBOARD_TOKEN`, `PAYMENT_WEBHOOK_SECRET` and the database password:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

| Setting | What it is |
| --- | --- |
| `DATABASE_URL` | The Postgres address, such as `postgres://user:password@host:5432/dbname`. |
| `ENTITLEMENT_SEED`, `ENTITLEMENT_KID` | The signing seed (64 hex characters) and its name, such as `k1`. |
| `ADMIN_TOKEN` | Guards the kill switches and the billing job. At least 24 characters. |
| `DASHBOARD_TOKEN` | Lets the hosted dashboard speak for the developers it signs in. Leave out to turn that off. |
| `MAIL_URL`, `MAIL_TOKEN`, `MAIL_FROM` | Your mail API address, its token and the sender. |
| `PAYMENT_WEBHOOK_SECRET` | The secret payment providers sign their notices with. At least 16 characters. |
| `REGION`, `VERSION` | Shown on the status page. |
| `LOG_LEVEL` | `debug`, `info` (the default), `warn` or `error`. |
| `SHUTDOWN_GRACE_MS`, `SHUTDOWN_TIMEOUT_MS` | How long to keep answering after a stop signal while load balancers move away (5 seconds), and the longest to wait for requests in progress (15 seconds). |

## Docker, on one machine

Good for a first trial or a small setup. You need a machine in the European Union if you want your data to stay there.

1. Copy the example settings and fill in every line.

   ```sh
   cd services/wallet
   cp .env.example .env
   ```

2. Start the service and its database.

   ```sh
   docker compose up -d --build
   ```

   If a secret is missing, Compose stops and names it. The database waits until it is healthy before the service starts.

3. Check it.

   ```sh
   curl http://localhost:8080/ready
   curl http://localhost:8080/health
   ```

   You see `{"ready":true}` and a short report with `"ok":true`.

4. Put it behind HTTPS. Use a reverse proxy such as Caddy or nginx, or your host's load balancer. The service itself speaks plain HTTP.

The container runs as a normal user (not root), with a read-only file system and no extra powers. Stopping it (`docker compose stop`) gives it 30 seconds to finish what it is doing.

## Fly.io

Region: Frankfurt (`fra`).

1. Install `flyctl` and sign in with `fly auth login`.
2. From `services/wallet`, create the app. Say no when it offers a database or to deploy now.

   ```sh
   fly launch --copy-config --no-deploy --config deploy/fly.toml
   ```

3. Make a Postgres in the same region and connect it. `fly postgres create` asks for a name and a region. Pick `fra`.

   ```sh
   fly postgres create --name kingsauth-wallet-db --region fra
   fly postgres attach kingsauth-wallet-db --app kingsauth-wallet-service
   ```

   Attaching sets `DATABASE_URL` for you.

4. Set the secrets.

   ```sh
   fly secrets set ENTITLEMENT_SEED=... ENTITLEMENT_KID=k1 ADMIN_TOKEN=... DASHBOARD_TOKEN=... \
     PAYMENT_WEBHOOK_SECRET=... MAIL_URL=https://... MAIL_TOKEN=... MAIL_FROM="KingsAuth <no-reply@your.domain>"
   ```

5. Deploy, with two machines so one can restart while the other answers.

   ```sh
   fly deploy --config deploy/fly.toml --ha
   curl https://kingsauth-wallet-service.fly.dev/ready
   ```

`deploy/fly.toml` checks `/ready` every 15 seconds and gives a stopping machine 30 seconds.

## Railway

Region: EU West (Amsterdam).

1. In Railway, make a new project and add **PostgreSQL**.
2. Add a service **from your GitHub repository**. In its settings, set **Root Directory** to `services/wallet`. Railway reads `railway.json` there and builds the `Dockerfile`.
3. In the service's **Settings**, set the region to **EU West (Amsterdam, Netherlands)**. Do the same for the database.
4. In **Variables**, add every setting from the table above. For the database, add `DATABASE_URL` as a reference to the database's `DATABASE_URL`.
5. Deploy. Under **Networking**, make a public address, then check it.

   ```sh
   curl https://<your-service>.up.railway.app/ready
   ```

`railway.json` asks for two copies of the service and a 20 second drain when one stops.

## Render

Region: Frankfurt.

1. In Render, choose **New**, then **Blueprint**, and pick your repository. Render reads `services/wallet/deploy/render.yaml`.
2. Fill in the values marked as asked for: `ENTITLEMENT_SEED`, `MAIL_URL`, `MAIL_TOKEN`, `MAIL_FROM`. Render makes `ADMIN_TOKEN`, `DASHBOARD_TOKEN` and `PAYMENT_WEBHOOK_SECRET` itself. Read them from the service's **Environment** tab and keep a copy.
3. Apply. The Blueprint makes a Frankfurt Postgres and two copies of the service, and checks `/ready`.
4. Check it.

   ```sh
   curl https://<your-service>.onrender.com/ready
   ```

## Test it

Whichever host you chose, three checks tell you it is right:

```sh
curl -s $SERVICE/live      # {"ok":true}
curl -s $SERVICE/ready     # {"ready":true}
curl -s $SERVICE/health    # "ok":true, the version and the region
```

Then start a second copy against the same database and watch the logs. A `migration applied` line shows once (the first start). The second copy starts without it, because the database is already set up.

To check the secrets guard, start the container with one secret removed. It exits with code 1 and a line that says `the wallet service cannot start` and names the missing setting.

## Behind the scenes

- **Migrations** are the files in `services/wallet/migrations`. They run on every start, each once, and a lock makes several copies starting together safe. A file that was changed after it was applied stops the start with a message, so nobody edits history by accident. Add a new file instead.
- **Readiness** answers `503` while the database is out of reach and while the service is stopping. That is what tells a load balancer to send requests elsewhere.
- **Stopping**: on a stop signal, `/ready` starts answering `503`, the service waits a few seconds while the load balancer notices, finishes the requests in progress, then closes the database connection.
- **Logs** are one JSON object per line. Request lines hold the method, path, status and time, and never the query string. Fields named like tokens or secrets are replaced with `[hidden]`.

## Next steps

- [The runbook](../wallet-service/runbook.md): kill switches, billing, alerts and what to do when something looks wrong.
- [Hosted wallet service](../wallet-service/README.md): what the service does for developers.
