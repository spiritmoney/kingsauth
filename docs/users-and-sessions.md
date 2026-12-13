# Users and sessions

A **user** is a person with an account in your app. A **session** is the proof that a person signed in on one device. KingsAuth creates both and keeps them in your database.

```ts
const { user, session } = await auth.getSession(request.headers);
```

## Users

Every user has an id, a name and, usually, an email address. A person who signs in with KingsChat may have no email, so never assume one exists. Show their name, or their id, when you need a label.

A user can have several ways to sign in: a password, a passkey, a KingsChat account, another provider. KingsAuth never joins two accounts because the emails look the same. A person connects another way to sign in on purpose, while signed in.

## Sessions

When someone signs in, KingsAuth makes a session and sets a cookie in their browser. The cookie holds a random token. Your database keeps only a scrambled, one-way copy of it, so even someone who steals the database cannot sign in with it. If someone reads your database, they cannot use it to sign in.

| What | Default |
| --- | --- |
| A session ends after this long unused | 7 days |
| A session ends this long after sign-in, used or not | 30 days |

Change both with `session.idleSeconds` and `session.absoluteSeconds`. See [Config](config.md#sessions-and-paths).

## Every device in a list

A person can see every device they are signed in on and sign any of them out. Your screens call `GET /api/auth/sessions` for the list and `POST /api/auth/sessions/revoke` to end one.

## Step-up: confirm it is really you

Some actions are risky: changing a password, deleting an account, sending money. For these, KingsAuth asks the person to confirm again. This is called **step-up**. A sign-in counts as fresh for 10 minutes. After that, a sensitive route answers `403 step_up_required`, and your screen asks for the password, a code or a passkey.

## Next steps

- [Sign-in methods](sign-in-methods.md): the ways people can prove who they are.
- [Two-step verification](two-step-verification.md): add a second step.
- [Routes](routes.md#sessions): the session routes.
