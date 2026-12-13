# User syncing (SCIM)

A company's identity system can add, change and remove people in one of your organizations by itself. The standard it uses is SCIM 2.0. People become members, and groups become units.

```js
scim: { enabled: true, defaultRole: "member", allowedDomains: ["acme.example"] },
```

This is part of the enterprise add-on ([Packages](packages.md)).

## What you'll build

An organization that stays in step with a customer's directory.

## Before you start

- The enterprise add-on, and [organizations](permissions.md) turned on.
- An organization for the customer, and an owner who can make tokens.

## Steps

1. Turn on SCIM. Set `allowedDomains`. It stops a customer's token from creating accounts on addresses they do not own.
2. The organization's owner makes a token with `POST /api/auth/org/scim/token/create`. They see it once.
3. Give the customer the address `{baseURL}/api/auth/scim/v2` and the token.

## Test it

In the customer's identity system, add a person. They appear in `GET /api/auth/org/members`. Remove them, and they leave.

## Behind the scenes

People provisioned this way start with `defaultRole`, and nothing stronger. Your roles apply as for anyone else. Someone with no email, such as a KingsChat user, shows their id as the user name. Tokens are stored only as hashes.

## Next steps

- [Company sign-in (SAML)](saml.md): let those people sign in.
- [Routes](routes.md#scim-provisioning): every SCIM route.
- [Teams and permissions](permissions.md): roles and units.
