# Start-up checks

KingsAuth checks your settings when your server starts, and says at once what is wrong, with one reason and one fix for each problem. You see the problem when you start the app, not when the first person tries to sign in.

```txt
✗ kingsauth can't start

  BASE_SEPOLIA_RPC_URL is empty.
  Wallets on base-sepolia need an RPC address.
```

When everything is right, it prints one line:

```txt
✓ kingsauth ready
```

## When the checks run

The checks run when your server loads your auth file. Some frameworks load files only when the first request arrives, so `kingsauth init` and `kingsauth add wallets` write a small start-up file that loads it earlier.

| Framework | The checks run when | Start-up file |
| --- | --- | --- |
| Next.js | the server starts (`npm run dev`, `next start`) | `instrumentation.ts` |
| SvelteKit | your server hooks load | `src/hooks.server.ts` |
| Nuxt | the server plugins load | `server/plugins/kingsauth.ts` |
| Astro | your middleware loads | `src/middleware.ts` |
| Express, NestJS, Hono, plain Node | your server file imports the auth file | none needed |

A problem in a setting that needs no network (the wallet key, the chain names, a missing address) stops the app the moment the auth file loads. A problem that needs a call, such as an address that does not answer, is found a moment later and also stops every request. After a failed check that involved a call, KingsAuth tries again from the next request after five seconds, because a provider can be down for a moment. The message prints once.

`npx kingsauth doctor` makes the same checks and a few more that need your built files, and exits with `1` when one fails, so it fits in CI. It prints its own report, not these lines.

## Wallet settings

| Message | Fix |
| --- | --- |
| `wallets.walletKey is empty.` | Write `walletKey: process.env.KINGSAUTH_WALLET_KEY` in auth.ts, and give it a random value of 32 characters or more. |
| `The wallet key is shorter than 32 characters.` | Use a random value, such as the one `npx kingsauth add wallets` prints. |
| `The wallet key is the same as KINGSAUTH_SECRET.` | Keep them apart: use a separate random value for `KINGSAUTH_WALLET_KEY`. |
| `wallets.chains is empty.` | Add a chain, such as: `npx kingsauth add wallets --chains base-sepolia`. |
| `"<chain>" is a main network.` | Wallets run on test networks until the audit. Use one of the supported keys, which the message lists. |
| `"<chain>" is not a supported chain.` | Use one of the supported keys, which the message lists. |
| `<CHAIN>_RPC_URL is empty.` | Wallets on `<chain>` need an RPC address. Set that variable to the address your node provider gave you for the network ([What an RPC address is](wallet-networks.md#what-an-rpc-address-is)). |
| `The RPC address for <chain> must start with https://.` | Copy the https address from your provider. `http://` is only for localhost. |

## Email and passkey settings

These stop the app the moment the auth file loads.

| Message | Fix |
| --- | --- |
| `email.provider is missing, and something in auth.ts sends email.` | Run `npx kingsauth add email --provider resend` (or smtp). Sign-up confirmation, codes, links, the admin API and organizations all send email. In development KingsAuth prints emails in your terminal instead and warns once. |
| `email.provider is the console mailer, which only prints emails.` | Use `resend(...)` or `smtp(...)` in production: run `npx kingsauth add email --provider resend`. |
| `email.provider is resend(...) but its apiKey is empty.` | Set `RESEND_API_KEY` in your environment. |
| `email.provider is smtp(...) but its url is empty.` | Set `SMTP_URL` in your environment, such as `smtps://user:password@smtp.example.com:465`. |
| `email.from is missing.` | Add `from: process.env.MAIL_FROM` to `email` in auth.ts (for example `"Your App <hello@your-domain.com>"`). |
| `passkeys.domain is missing.` | Add `domain` (your site's host) to `passkeys` in auth.ts. |
| `passkeys.domain is "<domain>" but baseURL's host is "<host>".` | Set `domain` to the host of your `baseURL`, or a parent domain of it. A passkey only works on the domain it was made for. In development this is a warning. |

## The RPC address, bundler and paymaster

These need a call to your provider. The message shows only the provider's host, never the full address, because the address usually holds an API key.

| Message | Fix |
| --- | --- |
| `The RPC at <host> could not be reached.` | Check the address, your network, and that the provider is up. |
| `The RPC at <host> refused the request (401).` | The key inside the address is wrong, expired or not allowed for this network. Make a new one in the provider's dashboard. |
| `The RPC at <host> answered 404: nothing is served at that address.` | Copy the full address from the provider's dashboard. |
| `The RPC at <host> did not answer like a JSON-RPC server.` | It must be the provider's JSON-RPC address, not a website. |
| `The RPC at <host> serves chain <a>, but <chain> is chain <b>.` | Use the address for the right network. Providers give one address per network. |
| `The RPC at <host> is limiting requests (429).` | A warning: you hit the free plan's limit. Wait a minute, or use a plan with more room. |
| `bundlerUrl is missing, and account: "safe" sends through a bundler.` | Set `<CHAIN>_BUNDLER_URL` to your provider's ERC-4337 bundler address ([Bundlers and paymasters](bundlers-and-paymasters.md)). |
| `The bundler at <host> serves chain <a>, but <chain> is chain <b>.` | Use the address your provider gives for this network. |
| `The bundler does not serve EntryPoint v0.7 ...` | KingsAuth uses EntryPoint v0.7. Turn it on in the provider's dashboard, or use a bundler that supports it. |
| `Smart accounts are not offered on <network> yet.` | Remove `account: "safe"` for this chain, or use another chain. |
| `EntryPoint v0.7 is not deployed on <network>.` | Smart accounts need it. Use another chain. |
| `Session keys are not offered on <network> ...` | Turn on `sessionKeys` for `ethereum-sepolia` only. |
| `Paymasters are a Pro feature, and wallets.plan is not "pro".` | Set `plan: "pro"` with your project key ([hosted wallet service](wallet-service/README.md)). |
| `The paymaster at <host> does not offer pm_getPaymasterStubData (ERC-7677).` | Use the provider's ERC-7677 paymaster address, which is often not the same as its bundler address. |

## Sign-in settings

| Message | Fix |
| --- | --- |
| `trustedOrigins is empty, so every sign-in from a browser will be refused.` | Set `trustedOrigins: ["https://your-app.example"]` in your auth file. |
| A wildcard, a path or a partial origin in `trustedOrigins` | List exact origins such as `https://app.example.com`. |
| `kingschat.clientId is empty.` | Set `KINGSCHAT_CLIENT_ID` to the client ID from the KingsChat developer portal. |
| `The callback address <address> is not https. ...` | Use an https `baseURL`. Plain `http` is only for localhost. |

## The database

| Message | Fix |
| --- | --- |
| `The database is behind: <n> migration(s) not applied.` | Run `npx kingsauth migrate` before the app starts. Put it in your deploy step. (In development KingsAuth migrates by itself, with the `pg` adapter.) |
| `The database did not answer: <reason>` | Check `DATABASE_URL` and that Postgres is running. |
| `Migration <name> was edited after it was applied.` | Restore the original file and add changes as a new numbered migration. |

In production KingsAuth never changes your database by itself. See [Going live](going-live.md).

## Next steps

- [The kingsauth command](cli.md): `init`, `add`, `doctor` and the rest.
- [Wallet troubleshooting](wallet-troubleshooting.md): what the wallet errors mean once the app is running.
- [Errors](errors.md): every error code the routes return.
