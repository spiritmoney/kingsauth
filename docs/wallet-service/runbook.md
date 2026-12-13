# Running the wallet service

For whoever operates the service. The code is in `services/wallet`. It is a small Node program with a Postgres database. It never holds keys or funds, so its worst failures are about plans and counts, not about anyone's money.

## What it needs

| Setting | What |
| --- | --- |
| `DATABASE_URL` | Postgres in the same region. Use a managed, highly available one with daily backups and point-in-time recovery. The service sets up its own tables when it starts (see [Host the wallet service](../hosting/wallet-service.md)). |
| `ENTITLEMENT_SEED`, `ENTITLEMENT_KID` | The private key that signs entitlements (32 bytes, hex) and its id. Required in production: the service refuses to start without it, and never signs with the development key there. |
| `ADMIN_TOKEN` | A long random token (24 characters or more) for the operator routes. Required in production. |
| `MAIL_URL`, `MAIL_TOKEN`, `MAIL_FROM` | An HTTPS mail API that takes a JSON POST. Sign-in codes and renewal notices go through it. |
| `PAYMENT_WEBHOOK_SECRET` | The secret the payment providers sign webhooks with. |
| `RATE_NGN_PER_USD`, `RATE_ESPEES_PER_USD` | What US$1 is in those currencies. Set by you; the service never looks rates up. |
| `REGION`, `PORT`, `VERSION` | Shown on the status page; the listener; the release. |

## Deploy to a European region

Step-by-step guides for Docker, Fly.io, Railway and Render are in [Host the wallet service](../hosting/wallet-service.md). `services/wallet/deploy/fly.toml` is a worked example for Frankfurt; any host that runs a container works the same way. The target is **99.9% available**, which is about 43 minutes a month. What that takes:

- **Two or more instances** in different zones of one EU region, behind a load balancer that checks `GET /ready` (it answers `503` when the database cannot be reached or the service is stopping; `GET /live` says only that the program runs, and `GET /health` gives details). Instances share nothing but the database, so any of them can answer any request and any of them can run the billing job.
- **A managed Postgres with a standby** in the same region and automatic failover. Keep backups and point-in-time recovery in the EU too.
- **Rolling deploys**: replace one instance at a time and wait for `/health`.
- **Alerts** on: `/health` failing from outside for two minutes, 5xx rate above 1%, the billing job not having run for an hour (`POST /v1/admin/billing/run` answers quickly and is safe to run any number of times), and the database's disk or connections.
- **Measure it**: count minutes where an external check of `/health` failed, against the month. Report it to developers on the status page.

What a developer sees when the service is down: nothing breaks. Sends carry on, usage waits and is sent later, and Pro features keep working on the last entitlement for up to two days (its day plus a day of grace).

## The signing key

1. Make it: `node services/wallet/scripts/entitlement-key.ts k1`. Put `ENTITLEMENT_SEED` and `ENTITLEMENT_KID` in your secret store. Nothing else keeps the seed.
2. Pin the public half in `wallet.wasm`: build the package with `KINGSAUTH_ENTITLEMENT_KEYS=k1:<hex>` (the script prints it). `KINGSAUTH_RELEASE=1 ./scripts/build-engine.sh` refuses to build without it, so a release can never trust only the development key. A build without it says `developmentKey: true` in `GET /wallets`.
3. **Rotating**: make `k2`, release a package that pins both (`k1:<hex>,k2:<hex>`), wait until developers have upgraded, then switch the service to `k2`. Entitlements last a day, so the switch needs no extra care. Retire `k1` in a later release. If the seed leaks, switch at once and release a package that pins only the new key: entitlements signed with the leaked key stop working for anyone who upgrades. Until they upgrade, a leaked key can only switch Pro features on for a project that has no right to them; it cannot touch a wallet.

## Switching things off

Both switches need `Authorization: Bearer $ADMIN_TOKEN`.

```bash
# One project
curl -X POST "$SERVICE/v1/admin/kill" -H "authorization: Bearer $ADMIN_TOKEN" -d '{"scope":"prjabc123...","on":true}'
# Everything
curl -X POST "$SERVICE/v1/admin/kill" -H "authorization: Bearer $ADMIN_TOKEN" -d '{"scope":"global","on":true,"reason":"incident"}'
```

What a switch does: the project (or every project) is issued entitlements with the Pro plan off and no features, so Pro features end within the hour plus the grace; usage reports from a switched-off project are refused (`project_disabled`); and with the global switch, sign-ups and new projects pause. What it does **not** do: it never blocks plain sends, and it cannot touch keys or funds, which it does not hold. Turn it off with `"on":false`. Every switch is in the audit records (`doc` rows of kind `audit`).

Use the project switch for abuse or a compromised project key (then ask the developer to make a new key). Use the global switch when the service itself may be giving wrong answers, such as after a bad deploy that mis-issued entitlements.

## The billing job

`POST /v1/admin/billing/run` (also run by every instance every 15 minutes) does three things, and is safe to repeat:

- **Lapses** Pro projects that are past their paid period plus 3 days (no grace when cancelled), or whose overage invoice has been unpaid for 14 days.
- **Invoices overage** for the month just ended, once per project and month (`invoice` rows). A month with 3,000 transactions costs US$10 beyond the plan.
- **Asks for renewals** three days ahead, by email with a checkout link, once per period.

It answers `{ lapsed, renewals, invoices }`. If a lapse looks wrong, look at the project's `plan`, `paidUntil` and its `payment` rows before changing anything. To give a project time, set `paidUntil` forward; to refund, handle it with the payment provider and let the plan lapse.

## Payments

A payment is `pending` until the provider's webhook settles it as `paid` or `failed`. Webhooks are checked with the provider's signature and applied once; a repeated one changes nothing. A paid subscription adds 30 days to the end of the paid period (or from today, if it had ended). An unknown payment reference is ignored.

To add a real provider, write a `PaymentProvider` (create a checkout, parse and verify its webhook) and put it in `server.ts` in place of the stub. Keep card and bank details on the provider's pages: the service never sees them.

## When something looks wrong

| Symptom | Look at | Do |
| --- | --- | --- |
| `/health` says `unreachable` | The database | Fail over or restore it. The service needs nothing else to come back. |
| Developers report `plan_required` | `GET /v1/projects/:id` for `plan` and `paidUntil`; whether the project or the global switch is on | Fix the cause; the next entitlement (within the hour) restores it. |
| Developers report `quota_reached` on Free | The month's usage; whether events were counted twice (ids are unique per project) | Upgrade them, or raise nothing by hand: the count is the record. |
| Usage looks too low | Is the developer's server reaching the service? Are reports refused as `invalid_signature` (a rotated key)? | Their `wallet_usage` table keeps waiting events; a new key makes them send again. |
| A developer lost their project key | | They use **New key** on the sign-up page. Rotating stops the old key and the old usage signature at once. |
| Entitlements stop verifying | The signing key id against the pinned ids in the package | Switch the service back to the key the developer's package pins. |
| A bad deploy | | Roll back one instance at a time; use the global kill switch if answers are wrong, not just slow. |

## Privacy

The service stores: a developer's email and sign-in sessions (a hash of each token); projects (name, a hash of the key, the key's first characters, plan, paid period); usage events (project, id, time, kind); payments (amount, currency, provider reference); an audit record of changes. Delete a developer's records on request, project by project. Usage events can be removed after the billing month has been invoiced and any dispute window has passed.
