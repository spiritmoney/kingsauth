# Troubleshooting

Something not working? Find your message below. Every error from a route has a stable `code`, and [Error codes](errors.md) lists them all.

```sh
npx kingsauth doctor
```

Run `doctor` first. It checks the common causes and tells you how to fix each.

## Before you start

Note the exact message or the `code` in the response. It points straight to the fix.

## Common problems

| What you see | Why | What to do |
| --- | --- | --- |
| `403 origin_not_trusted` on a `POST` | The request has no `Origin` header, or it is not in `trustedOrigins`. | Add your site's address to `trustedOrigins`. With `curl`, add `-H 'origin: http://localhost:3000'`. |
| KingsAuth will not start, and mentions a database | No `database` is set, or `DATABASE_URL` is empty. | Set `DATABASE_URL` and run `npx kingsauth migrate`. |
| It will not start, and mentions the secret | `KINGSAUTH_SECRET` is missing or short. | Make one with `npx kingsauth secret`, and put it in your environment. |
| It will not start, and mentions an email provider | Something sends email and `email.provider` or `email.from` is missing. | Run `npx kingsauth add email --provider resend`. While you build, `--provider console` prints emails in your terminal. |
| Signed in, but `session` is empty on the server | The cookie did not reach your server. | Check the browser sends cookies (`credentials: "include"` across origins) and that you pass the request headers to `getSession`. |
| `429 rate_limited` | Too many tries. | Wait for `retry-after` seconds. |
| `403 step_up_required` | A sensitive action needs a fresh check. | Ask for the password, a code or a passkey with `POST /step-up`, then try again. |
| `account_exists` after OAuth or KingsChat | The email already has an account, and KingsAuth never joins them by email. | Sign in the usual way, then connect the provider from the account page. |
| Passkeys stopped working after a change | The `rpId` changed. | Change it back. Passkeys belong to one `rpId`. |
| Wallet send answers `quota_reached` | The free 1,000 transactions are used. | Wait for next month or upgrade ([Usage and plans](usage-and-plans.md)). |

## Still stuck?

Copy the page you are on with **Copy as Markdown** and paste it to your AI assistant with your error. Or read the [FAQ](faq.md).

## Next steps

- [Error codes](errors.md): every code.
- [Going live checklist](going-live.md): before you launch.
- [FAQ](faq.md): common questions.
