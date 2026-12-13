# Other OAuth providers

Let people sign in with any provider that supports OAuth 2.0, such as Google or GitHub. OAuth is the standard behind buttons like "Sign in with Google": the person is sent to the provider, approves, and returns to your app signed in. You never see their provider password. You add the provider as configuration.

```js
oauthProviders: [{
  id: "example", name: "Example",
  clientId: process.env.EXAMPLE_CLIENT_ID,
  clientSecret: process.env.EXAMPLE_CLIENT_SECRET,
  authorizationURL: "https://accounts.example.com/oauth/authorize",
  tokenURL: "https://accounts.example.com/oauth/token",
  userInfoURL: "https://accounts.example.com/oauth/userinfo",
  scopes: ["openid", "email", "profile"],
}],
```

## What you'll build

A "Sign in with Example" button.

## Before you start

- A working app ([Quickstart](setup.md)).
- An app registered with the provider. You need its client ID and client secret.
- The provider's three addresses: authorize, token and user info.

## Steps

1. Register this redirect address with the provider: `https://your-app.example/api/auth/callback/example`. Use your own `baseURL` and the `id` you chose.
2. Add the provider to your auth file, as above.
3. Send people to `/api/auth/sign-in/oauth/example?callbackURL=/dashboard`.

## Test it

Open that address in your browser. You go to the provider, approve, and come back signed in. If the provider's email already has an account, you get `account_exists`. That is on purpose.

## Behind the scenes

KingsAuth uses PKCE and a state value tied to the browser with a cookie. A returning person is found by the provider's account id, never by email. KingsAuth uses the provider's access token once to read the profile and does not store it.

People who already have an account can connect the provider while signed in. See [Routes](routes.md#connected-accounts).

## Next steps

- [Sign-in methods](sign-in-methods.md): compare the options.
- [Config](config.md#oauth-providers): every provider option.
- [Error codes](errors.md): what `account_exists` and `email_missing` mean.
