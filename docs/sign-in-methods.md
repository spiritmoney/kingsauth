# Sign-in methods

KingsAuth supports several ways to sign in. Turn on the ones your app needs. People can use more than one.

| Method | Good for | Needs a mailer |
| --- | --- | --- |
| [KingsChat](kingschat.md) | Loveworld Kingdom apps. No new password. | No |
| [Email and password](email-and-password.md) | The familiar default. | For reset and verification |
| [Email codes and magic links](email-codes-and-magic-links.md) | No password to remember. | Yes |
| [Passkeys](passkeys.md) | The safest everyday sign-in. | No |
| [Other OAuth providers](oauth-providers.md) | Sign in with another account. | No |
| [Company sign-in (SAML)](saml.md) | Staff of a company. | No |

An **email provider** is the account that sends your email, such as Resend or an SMTP server. KingsAuth never sends email itself: you bring one with `npx kingsauth add email`.

## Which should I choose?

Start with what your people already have. If your app is for the Loveworld Kingdom community, offer KingsChat first. Add email and password or email codes for everyone else. Add passkeys so people who want the safest option can use it. If you are unsure, start with email and password. You can add other methods later without losing anyone.

Add [two-step verification](two-step-verification.md) when your app holds anything sensitive.

## Next steps

- [KingsChat](kingschat.md): the first one to add.
- [Email and password](email-and-password.md): the familiar default.
- [Security model](security-model.md): how each method is protected.
