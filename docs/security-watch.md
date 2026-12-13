# Security watch

Security watch looks for three attacks and answers each one the way you choose: many failed sign-ins from one address, a sign-in from too far away too soon, and a session cookie used in a different browser.

```js
sentinel: { enabled: true },
```

This is part of the enterprise add-on ([Packages](packages.md)). In the config it is called `sentinel`.

## What you'll build

Protection that blocks or challenges suspicious sign-ins, and an audit trail you can read.

## Before you start

The enterprise add-on. For the travel check, your proxy or CDN must set headers with the caller's position.

## Steps

1. Turn it on.

   ```js
   sentinel: {
     enabled: true,
     geo: { latitudeHeader: "x-vercel-ip-latitude", longitudeHeader: "x-vercel-ip-longitude" },
   },
   ```

2. Choose an action for each signal: `"block"`, `"step_up"` or `"off"`. Blocked sign-ins answer `403 sentinel_blocked`. With `"step_up"`, the sign-in works but the person must confirm again before anything sensitive.
3. Ask your screens to react. `GET /api/auth/session` shows `session.risk` when a session is flagged.

## Test it

Fail a sign-in against many accounts from one address. After the limit, you get `sentinel_blocked`, and an audit event `sentinel.credential_stuffing` appears.

## Behind the scenes

Addresses and accounts are stored as keyed hashes, and records expire with the window. Set the position headers only from your own proxy, and make sure it overwrites them. A store that fails never locks people out. KingsAuth lets the sign-in through and logs a warning.

## Next steps

- [Audit log drains](log-drains.md): send these events to your log store.
- [Two-step verification](two-step-verification.md): a second step for people.
- [Config](config.md#sentinel): every option.
