# Protect pages and API routes

Signed-out people should not reach private pages or private data. You protect a route by asking KingsAuth who is calling, then who may do what.

```ts
const user = await auth.requireUser(request);
```

## What you'll build

An API route that only signed-in people can call, a route that only people with a permission can call, and a route a script can call with an API key.

## Before you start

A working app with sign-in ([Quickstart](setup.md)). For permissions, turn on [organizations and roles](permissions.md).

## Steps

1. **Require a signed-in person.** One line. It returns the user, or stops the request: a page request is sent to your sign-in page, and any other request gets a `401`.

   ```ts
   const user = await auth.requireUser(request);
   ```

   To decide yourself, read the session instead. `user` is `null` when nobody is signed in:

   ```ts
   const { user } = await auth.getSession(request);
   ```

   Your framework may have a small helper so you do not write that by hand. Each is imported from `kingsauth/<framework>`.

   | Framework | Helper |
   | --- | --- |
   | Next.js | `nextAuth(auth)` gives `getUser()`, `requireUser()` (server components and actions) and `withUser(handler)` (route handlers). `authMiddleware({ protect: ["/dashboard"] })` sends signed-out visitors away early. |
   | Express | `app.use("/api", requireUser(auth))`, then read `req.user`. |
   | Hono | `app.use("/api/*", requireUser(auth))`, then `c.get("user")`. |
   | NestJS | `@UseGuards(createAuthGuard(auth))`, then read `req.user`. |
   | SvelteKit | `export const handle = authHandle(auth, { protect: ["/dashboard"] })`, then `event.locals.user`. |
   | Nuxt | `authMiddleware(auth, { protect: ["/dashboard"] })` in a server plugin, or `await requireUser(auth, event)` in a handler. |
   | Astro | `authMiddleware(auth, { protect: ["/dashboard"] })` in `src/middleware.ts`, then `Astro.locals.user`. |

   Next.js example, in a server component:

   ```ts
   import { nextAuth } from "kingsauth/next";
   import { auth } from "@/lib/auth";

   const { requireUser } = nextAuth(auth);

   export default async function Page() {
     const user = await requireUser(); // signed-out visitors go to /sign-in
     return <p>Hello, {user.name}</p>;
   }
   ```

2. **Require a permission.**

   ```ts
   const user = await auth.requireUser(request);
   if (!(await auth.can(user, "post:delete"))) return new Response("Not allowed", { status: 403 });
   ```

   Add `{ orgId, unitId }` as a third argument to check a person's roles in one organization.

3. **Let a script in with an API key.** The script sends `Authorization: Bearer ka_...`.

   ```ts
   const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
   if (!(await auth.can({ apiKey: key }, "report:read", { orgId }))) return new Response("Not allowed", { status: 403 });
   ```

4. **Ask for a fresh check before risky actions.** Routes that change a password, delete an account or send money answer `403 step_up_required`. Your screen asks for the password, a code or a passkey, then tries again.

## Test it

Call the route without a cookie and check you get `401`. Sign in and call it again. Call a permission route as someone without the role and check you get `403`.

## Behind the scenes

Hiding a button on your screen is only a convenience. The check on your server is the one that counts. Every decision a policy function makes goes to the audit log.

## Next steps

- [Teams and permissions](permissions.md): roles, units and your own rules.
- [Users and sessions](users-and-sessions.md): how step-up works.
- [Going live checklist](going-live.md): before you launch.
