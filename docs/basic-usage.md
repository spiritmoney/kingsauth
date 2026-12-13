# Basic usage

Once KingsAuth is set up, you use it in three places: your sign-in screens, your server code, and your database. This page shows each one with a small example.

```ts
const { user } = await auth.getSession(request.headers);
if (!user) return new Response("Please sign in", { status: 401 });
```

## What you'll build

A sign-up screen, a sign-in screen, and a server route that only signed-in people can reach.

## Before you start

Finish the [Quickstart](setup.md). You need a running app with KingsAuth mounted at `/api/auth`.

## Steps

1. **Sign people up.** Call the sign-up route from your screen.

   ```ts
   const res = await fetch("/api/auth/sign-up/email", {
     method: "POST",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({ email, password, name }),
   });
   ```

   Turn on email and password first with `emailAndPassword: { enabled: true }` in your auth file.

2. **Sign people in.**

   ```ts
   await fetch("/api/auth/sign-in/email", {
     method: "POST",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({ email, password }),
   });
   ```

   The browser now keeps a small note (a cookie) that proves the person is signed in, and sends it back on every request by itself. You do not need to store anything yourself.

3. **Read who is signed in, on your server.**

   ```ts
   const { user } = await auth.getSession(request.headers);
   ```

   `user` is `null` when nobody is signed in.

4. **Read who is signed in, on your screens.** Call `GET /api/auth/session`. It answers `{ "session": null, "user": null }` when nobody is signed in.

5. **Sign people out.** Send `POST /api/auth/sign-out` with an empty body.

## A small helper used on these pages

Several pages call a helper named `post`. It is not part of KingsAuth. It is this small function in your own screen code, which sends JSON and returns the answer:

```js
async function post(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}
```

## Test it

Sign up, then ask for the session:

```sh
curl -i -b cookies.txt http://localhost:3000/api/auth/session
```

With the session cookie, you get the user back. Without it, you get nulls. (`-b cookies.txt` sends the cookie saved by the `-c cookies.txt` option in the [Quickstart](setup.md#5-test-it-sign-up-and-sign-in).)

## Behind the scenes

KingsAuth keeps a random token in a cookie that your page's JavaScript cannot read, which stops many attacks. It stores only a hash of that token in your database, so anyone who reads the database cannot sign in as your users.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Users and sessions](users-and-sessions.md): how sessions work.
- [Routes](routes.md): every route, with its request and answer.
