# Company sign-in (SAML)

Let a company's staff sign in with the system their company already uses, such as Okta or Microsoft Entra. This is called single sign-on, and the standard it uses is SAML 2.0. KingsAuth is the service provider: it asks, and believes only an answer signed by a certificate you listed.

```js
saml: {
  providers: [{
    id: "acme",
    entityId: "https://idp.acme.example/entity",
    ssoUrl: "https://idp.acme.example/sso",
    certificates: [process.env.ACME_IDP_CERT],
    domains: ["acme.example"],
  }],
},
```

Company sign-in is part of the enterprise add-on. [Packages](packages.md) explains how to install it.

## What you'll build

A "Sign in with your company" button for one customer.

## Before you start

- The enterprise add-on: `npm install @kingsauth/enterprise`.
- From the company: its identity provider's name (entity ID), its sign-in address and its signing certificate.

## Steps

1. Add the company as a provider, as above. Set `domains` to the email domains it speaks for. Add `organization` to put new people into one of your organizations.
2. Give the company two addresses from your app: the metadata at `{baseURL}/api/auth/saml/acme/metadata`, or the sign-in address at `{baseURL}/api/auth/saml/acme/acs`.
3. Send people to `/api/auth/sign-in/saml/acme?callbackURL=/dashboard`.

## Test it

Open that address. You go to the company's sign-in page, then come back signed in. In the audit log you see the sign-in. A response with a bad signature redirects to `errorCallbackURL?error=saml_signature_invalid`.

## Behind the scenes

KingsAuth checks the signature on the assertion itself against your certificates, never against keys inside the response. It then checks the issuer, the audience and the time window, and that the assertion was not used before. People are matched by the company's own name for them, never by email alone.

## Next steps

- [User syncing (SCIM)](scim.md): keep a company's people in step.
- [Teams and permissions](permissions.md): give new people a role.
- [Config](config.md#saml): every option.
