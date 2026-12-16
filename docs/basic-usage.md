# Basic usage

Once KingsAuth is set up, you use it in two places: your screens, through a small typed client, and your server, through your `auth` object. This page shows each one with a short example.

```ts
// On a screen
const { data, error } = await client.signIn.email({ email, password });

// On your server
const user = await auth.requireUser(request);
```

## What you'll build

A sign-up screen, a sign-in screen, and a server route that only signed-in people can reach.

## Before you start

Finish the [Quickstart](setup.md). You need a running app with KingsAuth mounted at `/api/auth`.

## Steps

1. **Make the client.** Do it once, in a file your screens share.

   ```ts
   import { createClient } from "kingsauth/client";

   export const client = createClient();
   ```

   With no arguments it talks to the same address that served the page, at `/api/auth`. Outside a browser, or on another address, pass `createClient({ baseURL: "https://app.example.com" })`.

2. **Sign people up.**

   ```ts
   const { data, error } = await client.signUp.email({ name, email, password });
   ```

   Email and password sign-in is on unless you turn it off with `email: { password: false }`.

3. **Sign people in.**

   ```ts
   const { data, error } = await client.signIn.email({ email, password });
   if (error) showMessage(error.message);
   ```

   The browser now keeps a small note (a cookie) that proves the person is signed in, and sends it back on every request by itself. You do not need to store anything yourself.

4. **Read who is signed in, on your screens.**

   ```ts
   const { data } = await client.session();
   data?.user; // null when nobody is signed in
   ```

5. **Read who is signed in, on your server.** One line stops the request when nobody is:

   ```ts
   const user = await auth.requireUser(request);
   ```

   Or read the session and decide yourself. `user` is `null` when nobody is signed in:

   ```ts
   const { user } = await auth.getSession(request);
   ```

6. **Sign people out.**

   ```ts
   await client.signOut();
   ```

## Answers and errors

Every client method answers `{ data, error }` and never throws. Exactly one of them is `null`.

```ts
const { data, error } = await client.signIn.email({ email, password });
if (error) {
  // error.code is stable: "invalid_credentials", "email_not_verified", "rate_limited" ...
  // error.message is plain English you can show.
  // error.status is the HTTP status, or 0 when the server could not be reached.
}
```

Switch on `error.code`, not on the message. [Errors](errors.md) lists every code with its fix. When the server cannot be reached, `error.code` is `network_error`.

## When two-step verification is on

A person who turned on [two-step verification](two-step-verification.md) needs a second code after the password. Without any setup, `signIn` then answers `{ data: { secondStep: true, methods }, error: null }`. Or give `createClient` one function and every sign-in handles it for you:

```ts
const client = createClient({
  onSecondStep: () => openCodeBox(), // your screen; it calls client.twoStep.verify(code)
});
```

The `signIn` call you are waiting on finishes after `client.twoStep.verify(code)` succeeds.

## All the methods

| Group | Methods |
| --- | --- |
| Account | `signUp.email({ name, email, password })`, `signIn.email({ email, password })`, `signOut()`, `session()` |
| Codes and links | `signIn.code.send(email)`, `signIn.code.verify(email, code)`, `signIn.link(email, { callbackURL })` |
| Passkeys | `passkey.add()`, `signIn.passkey()`, `passkey.list()`, `passkey.remove(id)` |
| Two-step | `twoStep.enable()`, `twoStep.confirm(code)`, `twoStep.disable()`, `twoStep.verify(code)` |
| Password | `password.forgot(email, { redirectTo })`, `password.reset(token, newPassword)` |
| Email | `email.verify(token)`, `email.change(newEmail)`, `email.confirmChange(code)` |
| Before risky actions | `stepUp({ password })` |

Each group has its own page: [email and password](email-and-password.md), [codes and links](email-codes-and-magic-links.md), [passkeys](passkeys.md), [two-step verification](two-step-verification.md).

## Without the client

The client is a thin layer over plain routes, so any language can use them. A sign-in with `fetch`:

```ts
const res = await fetch("/api/auth/sign-in/email", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
```

[Routes](routes.md) lists every route with its request and answer.

## Test it

Sign up, then ask for the session:

```ts
await client.signUp.email({ name: "Ada", email: "ada@example.com", password: "a long passphrase" });
const { data } = await client.session();
console.log(data?.user?.email); // "ada@example.com"
```

Or with `curl`, saving the cookie with `-c cookies.txt` and sending it back with `-b cookies.txt`:

```sh
curl -i -b cookies.txt http://localhost:3000/api/auth/session
```

With the session cookie, you get the user back. Without it, you get nulls.

## Behind the scenes

KingsAuth keeps a random token in a cookie that your page's JavaScript cannot read, which stops many attacks. It stores only a hash of that token in your database, so anyone who reads the database cannot sign in as your users. The client never sees the token. It only calls your routes and hands you the answer.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out, one line per framework.
- [Users and sessions](users-and-sessions.md): how sessions work.
- [Routes](routes.md): every route, with its request and answer.
