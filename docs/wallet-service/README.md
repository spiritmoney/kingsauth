# The wallet service

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Its wallets need no hosted service to work. The wallet service is the optional hosted part: it gives each of your projects a key, counts wallet transactions, takes payment for the Pro plan and tells your server which plan it is on.

**It never holds keys or funds.** It does not see your users, their addresses, their amounts or their key pieces. It sees an email address for you, the names of your projects, and for every wallet transaction an id, a time and a kind (`send`, `session` or `userop`).

## Get a project key

1. Open the service's address in a browser and give your email. A code arrives; no password.
2. Create a project. The whole key (`kwp_...`) is shown once. Put it in your server's environment as `KINGSAUTH_PROJECT_KEY`. Keep it out of front-end code: `npx kingsauth doctor` warns if it reaches a client bundle. A lost key is replaced with **New key**; the old one stops working at once.
3. Tell KingsAuth about it:

```js
wallets: {
  projectKey: process.env.KINGSAUTH_PROJECT_KEY,
  entitlementUrl: process.env.KINGSAUTH_WALLET_SERVICE,   // the service's address
  chains: { /* as in wallets.md */ },
},
```

Run `npx kingsauth migrate` once: it adds the tables that hold the latest entitlement and the usage waiting to be counted.

## Plans

| | Free | Pro |
| --- | --- | --- |
| Price | nothing | US$29 a month for each project |
| Wallet transactions | 1,000 a month for each project | 1,000 included, then US$0.005 each |
| Paymaster sponsorship, fees in tokens, session keys | no | yes |

The price is the same for everyone. You can pay in US dollars, naira or Espees: the other two are the same US$ price at the rate the service shows at checkout.

A **wallet transaction** is a send, a session key's send or setup, or a smart account operation that was handed to the chain or the bundler. Making a wallet, recovering one and failed attempts are not counted. Counting is by id, so a report that is repeated is counted once.

**Over the free quota,** new sends from that project wait for the next month or an upgrade (`quota_reached`). Everything else carries on: balances, listing, recovery. **On Pro, nothing is blocked:** transactions beyond the first 1,000 are added to the next invoice.

## How your server and the service talk

Your server calls the service through its own `fetch`, like your RPC. Nothing else leaves it.

- About once an hour it asks for an **entitlement**: a signed statement of the project's plan that lasts a day. Pro features work only with a current one. If the service is down, the last entitlement keeps working until it ends and for one more day, then the Pro features switch off cleanly and plain sends carry on. See [wallets.md](../wallets.md#pro-features).
- Every few minutes (or sooner when 20 are waiting) it sends the **usage** waiting in the `wallet_usage` table, signed with a key derived from your project key. If the service is down they wait. A send is never held up for the service.

## Paying

Under **Upgrade to Pro**, pick a currency. You get a checkout address and the amount. When the payment is confirmed to the service, the project is on Pro for 30 days. Three days before it ends the service emails a link to renew. If a payment is not made, the project stays on Pro for three days more and then goes back to Free; an overage invoice unpaid after 14 days does the same. Going back to Free is clean: sends carry on, session keys are revoked and taken off the account (see [wallets.md](../wallets.md#pro-features)). Paying again brings Pro back. Choose **Free** in the API to end Pro at the end of the paid month.

This repository ships stub payment providers only. A real adapter for each currency implements `PaymentProvider` in `services/wallet/src/payments.ts` and needs that provider's own keys.

## The service's routes

All answers are JSON. Errors look like `{ "error": { "code", "message" } }`.

| Route | Who | What |
| --- | --- | --- |
| `POST /v1/signup` `{ email }` | anyone | Emails a code. Always answers `202`, whether or not the address is new. |
| `POST /v1/login` `{ email, code }` | anyone | `{ token, developer }`. Five tries a code. |
| `GET /v1/me` | developer | Who you are. |
| `GET /v1/projects` | developer | Your projects with their plan and this month's usage. |
| `POST /v1/projects` `{ name }` | developer | `201 { project, apiKey }`. The key is shown once. |
| `GET /v1/projects/:id` | developer | One project. |
| `PATCH /v1/projects/:id` `{ name }` | developer | Renames it. |
| `DELETE /v1/projects/:id` | developer | Deletes it, its keys and its usage counts. Its keys stop working at once. |
| `GET /v1/projects/:id/keys`, `POST /v1/projects/:id/keys` `{ name }`, `DELETE /v1/projects/:id/keys/:keyId` | developer | List, add (`201 { apiKey }`, shown once) and revoke keys. The key made with the project has the id `default`. Up to 20 added keys. |
| `GET /v1/projects/:id/entitlement` | developer | The plan, features and whether sends are blocked, as the service would sign them now. |
| `POST /v1/projects/:id/kill` `{ on }` | developer | The developer's own switch for a project. A project switched off by the operator stays off: `403 operator_switch`. |
| `GET /v1/projects/:id/usage?month=2027-03` | developer | `{ month, count, included, overageCents }`. |
| `POST /v1/projects/:id/rotate-key` | developer | A new key; the old one stops. |
| `POST /v1/projects/:id/plan` `{ plan: "pro", provider: "usd" \| "ngn" \| "espees" }` or `{ plan: "free" }` | developer | Starts a payment, or ends Pro at the end of the paid period. |
| `POST /v1/entitlement` | project key | `{ entitlement }`. |
| `GET /v1/usage` | project key | This month's usage for the project. |
| `POST /v1/usage` | signed by the project | Usage events; used by KingsAuth itself. |
| `POST /v1/payments/:provider/webhook` | provider | A payment settled. |
| `GET /health`, `GET /status` | anyone | Health as JSON, and as a plain page. |

The hosted dashboard (`apps/dashboard`) reaches the same developer routes with `DASHBOARD_TOKEN` and the header `x-kingsauth-developer: kd_<id>`, for a person it has already signed in with KingsAuth. Without `DASHBOARD_TOKEN` that way in is off.

The operator's own routes (kill switches, running the billing job) are in the [runbook](runbook.md).
