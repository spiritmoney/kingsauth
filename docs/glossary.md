# Glossary

Plain meanings for the words used in these docs.

```text
Words are listed from A to Z.
```

## Terms

| Word | What it means |
| --- | --- |
| **Adapter** | The small piece that lets KingsAuth talk to your database client, such as `pg`, Prisma, Drizzle or TypeORM. |
| **API key** | A secret a script uses to call your server with limited powers, instead of a person signing in. |
| **Audit log** | A record of what happened: sign-ins, changes to roles, wallet sends. |
| **Backup (wallet)** | One of the three parts of a wallet key. It is locked with the person's passkey, or saved in a file protected by a passphrase. |
| **Blockchain** | A shared public record of payments that no single company controls. Wallets send coins on one. |
| **Bundler** | A service that delivers your smart wallet's payments to the blockchain. |
| **Callback address** | The address a provider sends people back to after they sign in. |
| **Consent** | A person's recorded yes or no to something, such as marketing emails. |
| **Cookie** | A small note the browser keeps and sends back. KingsAuth uses one to remember a session. |
| **Enterprise add-on** | A separate package for organizations: company sign-in, automatic people lists, log forwarding and security watch. |
| **Entitlement** | Proof from the wallet service, which cannot be faked, of which plan a project is on. |
| **Handler** | The function KingsAuth gives you as `auth.handler`. Your server passes every web request that starts with `/api/auth` to it. |
| **Hash** | A scrambled fingerprint of a value. You can check a value against it, but you cannot turn it back into the value. A keyed hash is made with a secret only your server knows. |
| **Kill switch** | An emergency stop on a project. Owners press it to stop all wallet sends from that project until they turn it back on. |
| **Magic link** | A link sent by email that signs a person in when clicked. |
| **Mailer** | The code that sends email. KingsAuth never sends email itself: you bring one. |
| **Migrations** | A one-time command (`npx kingsauth migrate`) that creates the tables KingsAuth needs in your database. |
| **Network fee** | The small charge the blockchain takes for every payment it carries. |
| **OAuth** | The standard behind buttons such as "Sign in with Google". |
| **Organization** | A group of people in your app, such as a church zone or a company. |
| **Passkey** | A way to sign in with a fingerprint, face or device PIN, with nothing to type or steal. |
| **Paymaster** | A service that pays network fees on behalf of your users. |
| **Permission** | One thing a person may do, such as "edit members". In code it is written `resource:action`. |
| **Policy** | A function you write to add your own rules to permission checks. |
| **Postgres** | A common, free kind of database where KingsAuth keeps your people's accounts. You run one yourself or rent one from a hosting company. |
| **Project (hosted)** | One app in the dashboard, with its own key, usage and plan. |
| **Role** | A name for a set of permissions, such as `leader`. |
| **Route** | A web address on your server that does one job, such as `/api/auth/sign-in`. |
| **RPC address** | The address of a service that lets your server read and send on a blockchain. |
| **SAML** | A standard that lets a company's staff sign in with the system their company already uses. |
| **SCIM** | A standard that lets a company's system add, change and remove people in your app. |
| **Seed phrase** | The 12 or 24 secret words many wallets make people write down. KingsAuth wallets have none. |
| **Serverless** | A way of hosting where your app runs only when someone visits. Vercel is one. Scheduled jobs need to be set up by hand there. |
| **Session** | After someone signs in, your app needs to remember them on the next page load. A session is that memory, kept for one device. |
| **Session key** | A key that lets your app send from a wallet within a limit the person approved once. Not related to sign-in sessions. |
| **Smart wallet** | A wallet that is also a small program on the blockchain, so it can follow rules such as a daily limit. |
| **Step-up** | Asking a signed-in person to confirm again before a risky action. |
| **Testnet** | A practice network with coins that have no value. |
| **Token** | A digital coin that lives on a blockchain. |
| **Transaction (wallet)** | One payment sent from a wallet. The hosted plans count these. |
| **Trusted origin** | A website address (like `https://app.example.com`) that is allowed to send sign-in requests. Requests from other sites are refused. |
| **Two-step verification** | A second proof after the first, such as a code from an app. |
| **Unit** | A part inside an organization, such as a group or a cell. |

## Next steps

- [Introduction](README.md): what KingsAuth is.
- [FAQ](faq.md): common questions.
- [Security model](security-model.md): how it all fits together.
