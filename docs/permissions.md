# Teams and permissions

KingsAuth answers "who may do what" as well as "who is this". Checking who someone is is called authentication. Checking what they may do is called authorization. You group people into organizations, give them roles, and ask KingsAuth before you allow an action.

```js
if (!(await auth.can(user, "attendance:write", { orgId, unitId }))) return forbidden();
```

## What you'll build

A church app: a zone with groups, groups with cells, leaders who look after their own part, and a reporting script that reads attendance. Every option is in [config.md](config.md#organizations) and every route in [routes.md](routes.md#organizations). There are no screens: you build them on these routes.

## Before you start

You need a working app ([Quickstart](setup.md)) and an email provider, because invitations go out by email. Run `npx kingsauth add email --provider resend`; see [Email](config.md#email).

## The words

- An **organization** is a group of people, such as a church zone or a company.
- A **unit** is a part inside an organization, such as a group or a cell. Units nest.
- A **role** is a name for a set of permissions, such as `leader`.
- A **permission** is one thing a person may do, written `resource:action`, such as `attendance:write`.

## 1. Name your roles

Decide what people may do, as `resource:action` permissions, and group them into roles in your auth file:

```js
export const auth = kingsAuth({
  // ...
  organizations: { enabled: true },
  apiKeys: { enabled: true },
  permissions: {
    roles: {
      pastor: ["*"],
      leader: ["org:read", "unit:*", "member:*", "invitation:*", "attendance:*"],
      member: ["org:read", "member:read", "attendance:read"],
      reporter: ["attendance:read"],
    },
    creatorRole: "pastor",
  },
});
```

Run `npx kingsauth migrate` once; the tables for organizations and keys come with it.

## 2. Make the organization and its units

The pastor signs in and, from your screens, calls `POST /api/auth/org/create` with `{ "name": "Lagos Zone" }`. They become its first member, as `pastor`. Units go inside it and inside each other: `POST /org/unit/create` with `{ orgId, name: "Group 1" }`, then `{ orgId, parentId: group1, name: "Cell A" }`.

## 3. Invite people

`POST /org/invite` with `{ orgId, unitId: group1, email, role: "leader" }` emails a link to your `organizations.invitationPage`. Your page shows what the invitation is for with `GET /org/invitation?token=...`, asks the person to sign in or sign up with that address, and calls `POST /org/invitation/accept` with the token.

A leader of Group 1 can now look after Group 1 and every cell under it, and nothing else. Nobody can give a role stronger than their own, and the zone always keeps at least one pastor.

## 4. Check on your server

Your own routes ask KingsAuth before they act:

```js
const { user } = await auth.getSession(request.headers);
if (!user || !(await auth.can(user, "attendance:write", { orgId, unitId: cellId }))) {
  return new Response("Not allowed", { status: 403 });
}
```

Your screens can ask `POST /api/auth/can` to hide buttons people cannot use, but the server check is the one that counts. Without `orgId`, `auth.can` checks the user's app-wide role, set with `auth.setRole(userId, "reporter")`.

## 5. Add your own rules

Rules that depend on the thing being changed, or on the time, go in a policy function. It is asked after roles, on every check:

```js
permissions: {
  roles: { /* as above */ },
  policy: ({ user, action, resource }) => {
    if (action === "attendance:write" && resource.lockedAt) return { allow: false, reason: "the week is closed" };
  },
},
```

Each decision and its reason goes to the audit log (`GET /api/auth/admin/audit?type=policy.deny`).

## 6. Give a script a key

The reporting script has no browser. A leader makes an organization key from your settings screen with `POST /api/auth/api-key/create` and `{ name: "Reports", orgId, permissions: ["attendance:read"] }`, after confirming it is them. They copy the key once. The script sends it as `Authorization: Bearer ka_...`, and your route checks it:

```js
const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
if (!(await auth.can({ apiKey: key }, "attendance:read", { orgId }))) return new Response("Not allowed", { status: 403 });
```

The key keeps working when the leader moves on, can do only what is on its list, and stops the moment someone revokes it.

## Test it

Sign in as a person with a role, then call a route you protected with `auth.can`. A person whose role has the permission gets the normal answer. Everyone else gets `403 forbidden`. Change the person's role with `auth.setRole` and try again to see the answer change.

## What to remember

- Roles are yours; KingsAuth checks them the same way on its own routes and in `auth.can`.
- A role on a unit counts in every unit below it. App-wide roles do not reach into organizations.
- Your policy function can allow or deny anything, except that it cannot let in a banned user or reach past an API key's list. If it throws, the answer is no.
- Every change to organizations, members, invitations and keys, and every policy decision, is in the audit log.

## Behind the scenes

KingsAuth stores organizations, units, members and invitations in your database. The roles come from your auth file, so you can change what a role may do without touching the data. A role on a unit counts in every unit below it.

## Next steps

- [Protect pages and API routes](protect-routes.md): use `auth.can` in your own code.
- [User syncing (SCIM)](scim.md): let a company keep its people in step.
- [Config](config.md#permissions): every permissions option.
