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
| **Backup (wallet)** | One of the three parts of a wallet key. It is sealed by the person's passkey or saved in a file with a passphrase. |
| **Bundler** | A service that sends smart wallet operations to the network for you. |
| **Callback address** | The address a provider sends people back to after they sign in. |
| **Consent** | A person's recorded yes or no to something, such as marketing emails. |
| **Cookie** | A small note the browser keeps and sends back. KingsAuth uses one to remember a session. |
| **Entitlement** | A short, signed statement from the wallet service saying which plan a project is on. |
| **Handler** | The one function that receives every request under `/api/auth` and answers it. |
| **Kill switch** | A switch that stops a project's wallet sends at once. |
| **Magic link** | A link sent by email that signs a person in when clicked. |
| **Mailer** | The code that sends email. KingsAuth never sends email itself: you bring one. |
| **OAuth** | A standard way to sign in with an account from another service. |
| **Organization** | A group of people in your app, such as a church zone or a company. |
| **Passkey** | A way to sign in with a fingerprint, face or device PIN, with nothing to type or steal. |
| **Paymaster** | A service that pays network fees on behalf of your users. |
| **Permission** | One thing a person may do, written `resource:action`. |
| **Policy** | A function you write to add your own rules to permission checks. |
| **Project (hosted)** | One app in the dashboard, with its own key, usage and plan. |
| **Role** | A name for a set of permissions, such as `leader`. |
| **RPC address** | The address of a node your server uses to read and send on a network. |
| **SAML** | A standard that lets a company's staff sign in with the system their company already uses. |
| **SCIM** | A standard that lets a company's system add, change and remove people in your app. |
| **Seed phrase** | The 12 or 24 words many wallets ask people to write down. KingsAuth wallets have none. |
| **Session** | The proof that a person signed in on one device. |
| **Session key** | A key that lets your app send from a wallet within a limit the person approved once. |
| **Smart wallet** | A wallet that is also a small program on the network, so it can follow rules. |
| **Step-up** | Asking a signed-in person to confirm again before a risky action. |
| **Testnet** | A practice network with coins that have no value. |
| **Trusted origin** | An address you allow to send requests to your routes. |
| **Hash** | A scrambled fingerprint of something. KingsAuth keeps hashes of codes and sessions, so a stolen copy of the records cannot be used to sign in. |
| **Kill switch** | An emergency stop on a project. Owners press it to stop all wallet sends from that project until they turn it back on. |
| **Seed phrase** | The twelve or more secret words some wallets make people write down. KingsAuth wallets have none. |
| **Route** | A web address on your server that does one job, such as `/api/auth/sign-in`. |
| **Two-step verification** | A second proof after the first, such as a code from an app. |
| **Unit** | A part inside an organization, such as a group or a cell. |

## Next steps

- [Introduction](README.md): what KingsAuth is.
- [FAQ](faq.md): common questions.
- [Security model](security-model.md): how it all fits together.
