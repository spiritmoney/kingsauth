# Sign users into your other apps

KingsAuth can be the sign-in for your other apps. People sign in once, and each app asks KingsAuth who they are. The standard is OpenID Connect.

```js
oidcProvider: {
  enabled: true,
  loginPage: "/sign-in",
  consentPage: "/consent",
  clients: [{ id: "notes", name: "Notes", secret: process.env.NOTES_CLIENT_SECRET, redirectUris: ["https://notes.example.com/callback"] }],
},
```

This is part of the enterprise add-on ([Packages](packages.md)).

## What you'll build

A second app, "Notes", whose people sign in through your KingsAuth app.

## Before you start

- The enterprise add-on.
- A sign-in page and a consent page in your main app. The consent page asks "Allow this app?".

## Steps

1. Add the app as a client with its exact redirect addresses. Use a secret of at least 32 random characters.
2. Point the second app at `{baseURL}/api/auth/.well-known/openid-configuration`. Most sign-in libraries read everything they need from there.
3. For your own apps, set `firstParty: true` to skip the consent screen.

## Test it

Open the second app and choose sign in. You go to your sign-in page, then your consent page, then back signed in.

## Behind the scenes

The signing key comes from your app secret, so every server has the same one and nothing is stored. Rotate it by changing `keyId`. Apps without a secret, such as mobile apps, are protected by PKCE.

## Next steps

- [Routes](routes.md#sign-in-with-kingsauth-openid-connect): every route.
- [Config](config.md#sign-in-with-kingsauth): every option.
- [Security model](security-model.md): how tokens are protected.
