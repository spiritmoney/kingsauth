# Audit log drains

KingsAuth writes an audit log of what happens: sign-ins, role changes, wallet sends. A log drain sends those events to your own log store as they happen.

```js
logDrains: { enabled: true, url: "https://logs.example.com/kingsauth", secret: process.env.LOG_DRAIN_SECRET },
```

This is part of the enterprise add-on ([Packages](packages.md)).

## What you'll build

An endpoint that receives signed batches of events and stores them.

## Before you start

The enterprise add-on, and an HTTPS endpoint you control.

## Steps

1. Turn it on with the endpoint and a secret of at least 32 random characters.
2. Check each batch's signature in your endpoint.

   ```js
   import { createHmac, timingSafeEqual } from "node:crypto";

   function checkBatch(rawBody, header, secret) {
     const t = /t=(\d+)/.exec(header)?.[1], v1 = /v1=([0-9a-f]+)/.exec(header)?.[1];
     if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
     const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
     const given = Buffer.from(v1, "hex");
     return given.length === expected.length && timingSafeEqual(given, expected);
   }
   ```

3. Answer with any 2xx to say you have the batch.

## Test it

Sign in to your app and watch your endpoint receive a batch within 30 seconds.

## Behind the scenes

Delivery happens at least once, so use each event's `id` to drop repeats. If your endpoint is down, events wait, and failures back off from 30 seconds up to an hour. Where servers do not run for long, call `auth.drainLogs()` from a scheduled job. Events include details such as IP addresses, so keep your endpoint as private as your database.

## Next steps

- [Security watch](security-watch.md): turn on alerts for attacks.
- [Config](config.md#log-drains): every option.
- [Going live checklist](going-live.md): before you launch.
