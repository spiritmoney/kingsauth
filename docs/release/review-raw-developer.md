# Review by a developer new to authentication

Persona: has built simple websites, never added sign-in, sessions, OAuth, passkeys or permissions.

## landing.txt

1. "Add sign-in, user accounts, teams and wallets to your app in minutes."
   - Why: "wallets" appears in the first sentence with no hint of what kind (money? crypto?). A newcomer expects auth only, so this is a jolt.
   - Rewrite: "Add sign-in, user accounts and teams to your app in minutes. If you want, you can also give each person a digital wallet for payments."
2. "RUN THIS IN YOUR APP'S FOLDER. IT FINDS YOUR FRAMEWORK AND SETS EVERYTHING UP." (`npx kingsauth init`)
   - Why: "framework" and "everything" are vague. It does not say it edits files, writes secrets to `.env` or needs a database first. The next thing I hit is a missing Postgres.
   - Rewrite: "Run this in your app's folder. It looks at your project, adds the files KingsAuth needs and a few lines to your .env file. You will need a Postgres database; the Quickstart shows how to get one."
3. "Terminal / AI prompt / llms.txt" tabs.
   - Why: I do not know what "llms.txt" is or why it sits next to a terminal command.
   - Rewrite: "llms.txt: a plain-text map of these docs that AI assistants can read."
4. "Built for Loveworld Kingdom developers: sign in with KingsChat works out of the box."
   - Why: "works out of the box" sits next to a card that later needs a client id, so it reads as an overclaim. Also KingsChat is never explained for readers outside the community.
   - Rewrite: "If your people use KingsChat, they can sign in with it. You add your KingsChat app details and it works."
5. "Passkeys and two-step codes: Sign in with a fingerprint or face. Ask for a second step when it matters."
   - Why: neither "passkey" nor "second step" is defined here. "When it matters" is vague.
   - Rewrite: "Passkeys let people sign in with a fingerprint, face or device PIN instead of a password. Two-step codes ask for a short code from a phone app as well, which you can require for sensitive actions."
6. "Wallets for every user: A wallet for each person, with no seed phrase to lose."
   - Why: "seed phrase" is jargon, and the balance panel shows "12.50 USDC" and "Base Sepolia" with no explanation.
   - Rewrite: "Each person gets a digital wallet to hold and send tokens. Many wallets make people write down 12 or 24 secret words; these do not."
7. "Teams, roles and permissions: Organizations, roles and API keys, plus a rule you write for who may do what."
   - Why: "API keys" and "organizations" arrive without any explanation. The card jumps from sign-in to authorization with no bridge.
   - Rewrite: "Put people into teams, give each team member a role such as editor or viewer, and decide what each role may do."
8. "Works with any framework... One handler: request in, response out."
   - Why: "handler" is undefined. I do not know what I would write.
   - Rewrite: "KingsAuth is one function on your server. It receives the web request, does the sign-in work and sends back a response."
9. "Company sign-in: SAML, SCIM, OpenID Connect ... Users synced 248"
   - Why: three unexplained acronyms on a card for newcomers, and "Users synced" shows a fake number without saying what syncing is.
   - Rewrite: "Company sign-in lets a business's staff use the login they already have at work. You will not need this for a small app."
10. "Security watch: See blocked sign-ins and new devices as they happen."
    - Why: the Enterprise add-on is hidden. Only the ADD-ONS logo strip below hints that this card is not in the base package.
    - Rewrite: add "(Enterprise add-on)" to the cards that need it: Company sign-in and Security watch.
11. "Your own database: Postgres, with Prisma, Drizzle or TypeORM if you use them."
    - Why: a newcomer may not have a database at all and does not learn it is required, or that they must run one themselves.
    - Rewrite: "Your own database. KingsAuth stores users in a Postgres database that you run or rent. If you already use Prisma, Drizzle or TypeORM, it works with them."
12. AUTH.TS code sample.
    - Why: the first example already turns on KingsChat, passkeys, organizations and wallets together, with env vars and `pgAdapter` unexplained. It looks like a lot of setup, which is the opposite of "in minutes".
    - Rewrite: show a five-line version first (database, secret, email and password), then "Add more by adding lines."
13. "The wallet's key is split into three parts... Any two can approve a payment."
    - Why: "key" is not defined (a secret that proves ownership?). Also "Sealed in your database" and "Sealed by a passkey or a file" use "sealed" with no meaning.
    - Rewrite: "Each wallet has a secret key. KingsAuth breaks it into three pieces: one on the person's device, one on your server, and one in a backup. Any two pieces can approve a payment. Each piece is stored scrambled (encrypted)."
14. "Smart wallets. Each wallet is an account that can follow rules you set." / "Network fees paid for users." / "Spending limits."
    - Why: "network fees" is never explained (what network?), and "Smart wallets" and "ask for a fresh check on larger sends" assume blockchain knowledge.
    - Rewrite: "Sending tokens costs a small fee on the blockchain. Your app can pay that fee so users never need to buy extra coins."
15. "Wallets that facilitate Espees transactions come with the Espees network's test network."
    - Why: Espees is not introduced. "test network" is not explained on the page.
    - Rewrite: "Wallets work on practice networks today (coins with no real value). Espees support follows when its practice network is ready."
16. "Hosted dashboard ... Kill switch" and "TRANSACTIONS 412 / 1,000".
    - Why: I did not know there is a hosted part. "Projects and keys" here means something different from the docs' "API key" and "session key". "Kill switch" is dramatic with no context.
    - Rewrite: "The dashboard is only for the wallet service we host. If you do not use wallets, you never need it."
17. "Security, in plain words: Passwords are hashed with argon2id... Session tokens, codes and links are stored only as hashes."
    - Why: the heading promises plain words, then uses "hashed", "argon2id", "session tokens" and "audit log" without defining them.
    - Rewrite: "Passwords are scrambled with a slow, one-way method, so nobody can read them back, even from the database."
18. "Plans ... then $0.005 each ... Session keys and fees in tokens"
    - Why: "Session keys" and "fees in tokens" are unknown. "Wallet transactions" is the only metered thing, so a non-wallet developer cannot tell if the library is free for them.
    - Rewrite: "Everything for sign-in is free. Plans only apply to the optional wallet service."
19. Landing page jumps ahead overall.
    - Why: it never says in one sentence what authentication, a session or a handler is, and it never says what you must already have (Postgres, a server). The page shows nine features before the reader learns how to start with one.

## README.md

20. "It runs on your own server, keeps user data in your own Postgres database, and works with any framework."
    - Why: "Postgres" and "framework" are assumed. I do not know if I must run a database myself.
    - Rewrite: "It runs on your own server and stores user data in a Postgres database, which is a common kind of database you can run yourself or rent."
21. "That one command finds your framework, writes your auth file and connects KingsAuth to your app."
    - Why: "auth file" appears here for the first time without a definition. "Connects" is vague.
    - Rewrite: "That command looks at your project and creates one small file called your auth file, where you turn features on. It also adds a route so your pages can talk to KingsAuth."
22. "KingsAuth ships no screens."
    - Why: "ships" is developer-release jargon, and I wonder whether I must design and build all forms. No hint of how big that job is.
    - Rewrite: "KingsAuth gives you no ready-made pages. You build your own sign-in form and call KingsAuth from it. The Quickstart shows how small that can be."
23. Feature list items "Email codes and magic links", "Wallets", "Company sign-in", "Security watch".
    - Why: all twelve are listed with equal weight. A newcomer cannot tell which two to start with.
    - Rewrite: add "Start with: email and password. Add the rest later."
24. The diagram: "/api/auth/*", "Your own routes ask KingsAuth 'who is this?' and 'may they?'"
    - Why: "routes" is used loosely, and `/api/auth/*` is never explained as a path on my own server.
    - Rewrite: "Your server gets a new set of web addresses starting with /api/auth. KingsAuth answers those. Your own code can also ask KingsAuth who is signed in."
25. "Want the ideas first? Start with Users and sessions."
    - Why: the pointer to the ideas page comes after the quickstart link. A truly new reader would want it first, and no page explains authentication versus authorization.
    - Rewrite: add a short "Two questions" section: "Authentication asks who you are. Authorization asks what you may do."

## installation.md

26. "You need Node 22.6 or later and a Postgres database." / "A free database from any provider works, or run one on your computer."
    - Why: no provider is named, no command to run one locally, no example `DATABASE_URL`. I am stuck if I have never used Postgres.
    - Rewrite: "Do not have one? Use a free hosted Postgres from a provider such as Neon or Supabase, or run `docker run -p 5432:5432 -e POSTGRES_PASSWORD=pw postgres`. Copy the connection address; you will paste it in the Quickstart." (Or link a Postgres page right here.)
27. "A server. KingsAuth runs on the server side of your app. It does not run in the browser."
    - Why: if my site is only static HTML, I do not know whether this applies.
    - Rewrite: "KingsAuth needs code that runs on a server, such as Node, Next.js or Express. A purely static site cannot use it."
28. "Add the optional extras only if you need them... `@kingsauth/enterprise` ... SAML, SCIM, log drains and security watch."
    - Why: four unexplained terms at once, and "sign-in for your other apps" is cryptic.
    - Rewrite: "Skip this step for now. It is for companies that need staff sign-in through their own systems."
29. "The package carries a small engine compiled to WebAssembly."
    - Why: "WebAssembly" and "engine" worry a beginner (do I need a compiler?).
    - Rewrite: "Under the hood KingsAuth ships a prebuilt piece of code that runs inside Node. You do nothing to set it up."
30. "`doctor` checks your secret, your database and your settings."
    - Why: running `doctor` before `init` seems pointless, and "your secret" has not been introduced.
    - Rewrite: "Run this after the Quickstart. It checks that your setup is complete and tells you what to fix."

## setup.md

31. "A person and an AI agent can both follow these steps."
    - Why: an odd opener for a beginner, and it dilutes the human tone.
    - Rewrite: "These steps work for you, or for an AI assistant you ask to do them."
32. "`npx kingsauth init --yes`" (before "Step 1" explanations)
    - Why: the command appears with `--yes` before I know what it skips. I do not know what I am agreeing to.
    - Rewrite: "`--yes` accepts the standard choices so it does not stop to ask you questions."
33. "Finds your framework in `package.json`: Next.js, SvelteKit, Nuxt, Astro, Hono, Express, or plain Node."
    - Why: I do not know which of these I use if I only built simple sites. No guidance for people with no framework.
    - Rewrite: "If you do not use any of these, choose plain Node. You can start from an empty folder, see below."
34. "Writes your auth file where your framework expects it: `lib/auth.js` for Next.js, `src/lib/server/auth.js` for SvelteKit..."
    - Why: a five-way file path list is noise for one reader. Only one applies.
    - Rewrite: "It creates one file, for example `lib/auth.js` in Next.js. The command prints the exact path."
35. "Mounts KingsAuth at `/api/auth/*`: a catch-all route file ... or one line after `express()` or `new Hono()`."
    - Why: "mounts" and "catch-all route" are unexplained.
    - Rewrite: "It adds one route that passes every web address starting with /api/auth to KingsAuth. Think of it as a front door."
36. "Adds `KINGSAUTH_SECRET` and `KINGSAUTH_URL` to your `.env` file."
    - Why: I never learn what the secret is for, how long it should be, or what happens if I lose it. `.env` is assumed known.
    - Rewrite: "KINGSAUTH_SECRET is a long random string KingsAuth uses to protect sessions. Keep it private and do not lose it. KINGSAUTH_URL is the address your app runs at, such as http://localhost:3000. A `.env` file holds private settings and is never committed."
37. "Starting from an empty folder? Run `npm init -y` first, then `npm install kingsauth pg` (or the path to a `.tgz` file if you were given one)..."
    - Why: the `.tgz` aside is confusing, and this key beginner path is buried in the middle of step 1.
    - Rewrite: move it to its own short subsection, "Starting from nothing", and drop the `.tgz` clause.
38. "`auth.handler` takes a standard web `Request` and returns a `Response`... wrap it: `toNodeHandler(auth.handler)`"
    - Why: assumes I know the web Request/Response standard and Node `http`. Where `toNodeHandler` goes is not shown.
    - Rewrite: "If you wrote your server with Node's own http module, use `http.createServer(toNodeHandler(auth.handler))`."
39. "Put your database address in `.env`: `DATABASE_URL=postgres://user:password@localhost:5432/myapp`"
    - Why: no explanation of each piece, and no step to create the database `myapp` first. I would hit a "database does not exist" error.
    - Rewrite: "Create an empty database (for example `createdb myapp`), then put its address in .env. The address has the form postgres://USER:PASSWORD@HOST:PORT/DATABASE."
40. "This creates KingsAuth's tables: `user`, `account`, `session`, `verification`, `audit_event`, `rate_limit`, `passkey`, `two_factor`, `backup_code` and `account_reset`."
    - Why: a long list of table names a newcomer cannot use, plus "migrations", "applied in order", "each in its own transaction".
    - Rewrite: "This creates the tables KingsAuth needs in your database (users, sessions and a few more). It is safe to run again."
41. "If you manage your schema with Prisma, Drizzle or TypeORM, print KingsAuth's tables..."
    - Why: "schema", "ORM" (`--orm`) undefined. Dead end for a beginner who does not use one.
    - Rewrite: "Skip this unless you already use Prisma, Drizzle or TypeORM."
42. "`doctor` ... neither your secret, your wallet key nor any OAuth client secret appears in a client bundle."
    - Why: "client bundle", "wallet key", "OAuth client secret" all appear before I know them. "Exits with 1" and "CI" are also assumed.
    - Rewrite: "doctor checks that your secret, your database and your settings are fine, and that no private value has slipped into code that is sent to the browser. If something is wrong it says what and how to fix it."
43. "Start your app (`npm start`...). From your own screens, or with `curl`:" then `curl -i ... -H 'origin: ...'`
    - Why: the `origin` header is a surprise. Later text says browsers send it, but a beginner copying the curl does not know why it is needed. The port 3000 is assumed, but Express and others differ.
    - Rewrite: "The Origin header tells KingsAuth which website the request came from. Browsers add it for you; with curl you add it by hand. Change 3000 if your app uses another port."
44. "The response sets a `kingsauth.session` cookie and returns the user."
    - Why: `curl -i` shows headers but the doc does not show what a good answer looks like. No sample output, so I cannot tell if I succeeded.
    - Rewrite: show a sample `200` response, and explain that `curl` forgets the cookie unless you use `-c cookies.txt -b cookies.txt`.
45. "Read the session on the server" code block uses `request.headers`.
    - Why: where does `request` come from? Which file do I paste this into?
    - Rewrite: "Put this in any server route or API handler where you get a web request."
46. "Over `https` the session cookie is named `__Host-kingsauth.session` and is marked `Secure`."
    - Why: "marked Secure", the `__Host-` prefix and `trustedOrigins` are all unexplained here.
    - Rewrite: "In production use an https address. KingsAuth then uses a stricter cookie that only travels over a secure connection."
47. "set `ipAddress.headers` so rate limits see each visitor's real address"
    - Why: "rate limits" and "behind a proxy" are not explained, and there is no example value.
    - Rewrite: "KingsAuth slows down people who try too many times. Behind a host such as Vercel, tell it which header holds the visitor's address; see Config."
48. "For AI agents ... Exit codes: 0 success, 1 a check or command failed, 2 wrong usage."
    - Why: this section interrupts a human flow before "Behind the scenes". Skippable but not labelled so.
    - Rewrite: label it "Optional: for AI assistants and scripts".
49. Stuck point: Quickstart ends at curl. There is no worked example of a real sign-in form (HTML plus fetch) and no way to see `auth.ts` in full.
    - Next step needed: link "Build your first sign-in page" to basic-usage with a full copy-paste form.

## basic-usage.md

50. "you use it in three places: your sign-in screens, your server code, and your database."
    - Why: the page then covers screens and server code but never the database. The promise is not kept.
    - Rewrite: "You use it in two places: your screens and your server code."
51. Step 1 `fetch("/api/auth/sign-up/email", ...)` with variables `email`, `password`, `name`.
    - Why: no form markup, no response handling, no errors, and it never says to check `res.ok`. Missing a `credentials` note for other origins.
    - Rewrite: show a minimal HTML form with submit handler and say what happens when `res.ok` is false.
52. "Turn on email and password first with `emailAndPassword: { enabled: true }` in your auth file."
    - Why: placed after the code, so I run into it too late. The auth file location is not restated.
    - Rewrite: put it first, as step 0, and say "in the file `init` made for you, for example lib/auth.js."
53. "The browser now holds a session cookie. You do not need to store anything yourself."
    - Why: "session cookie" has not been explained here; a beginner may think they must save a token.
    - Rewrite: "The browser keeps a small note (a cookie) that proves the person is signed in. It sends it back on every request automatically."
54. Step 4 "Read who is signed in, on your screens."
    - Why: for static pages there is no `fetch("/api/auth/session")` example, and no hint of when to call it.
    - Rewrite: add a three-line fetch example and say "Call it when your page loads."
55. "Test it: `curl -i http://localhost:3000/api/auth/session` ... With the session cookie, you get the user back."
    - Why: the command shown has no cookie, so it will always return nulls, which contradicts the sentence.
    - Rewrite: "Use `curl -b cookies.txt` after saving the cookie with `-c cookies.txt` at sign-up."
56. "KingsAuth stores a random token in an `HttpOnly` cookie."
    - Why: `HttpOnly` is jargon with no meaning given.
    - Rewrite: "It uses a cookie that your page's JavaScript cannot read, which stops many attacks."

## users-and-sessions.md

57. "A session is the proof that a person signed in on one device."
    - Why: "proof" is abstract. The best place to explain statelessness and why sessions exist; no sentence says why a session is needed after login.
    - Rewrite: "After someone signs in, your app needs to remember them on the next page load. A session is that memory, kept for one device."
58. "Your database holds only a hash of it."
    - Why: "hash" is never defined on this page.
    - Rewrite: "Your database keeps a scrambled, one-way copy of the token, so even someone who steals the database cannot sign in with it."
59. "Every user has an id, a name and, usually, an email address."
    - Why: where do I find the shape of a user (fields)? No example object.
    - Rewrite: show a sample `user` JSON.
60. "A user can have several ways to sign in... KingsAuth never joins two accounts because the emails look the same."
    - Why: contradicts the first half of the paragraph for a beginner: why would I think they join? The consequence (two accounts for one person) is unexplained.
    - Rewrite: "If the same person signs up once with a password and once with Google, KingsAuth treats them as two accounts unless they link them while signed in. We do this for safety."
61. "A sign-in counts as fresh for 10 minutes... a sensitive route answers `403 step_up_required`"
    - Why: which routes are sensitive? What does "fresh" mean? How does my screen ask and retry?
    - Rewrite: "Some routes, such as changing a password, need the person to have signed in within the last 10 minutes. If not, KingsAuth answers 'step_up_required'. Your screen then asks for the password again and retries."
62. "Step-up: confirm it is really you ... Change both with `session.idleSeconds`"
    - Why: the table is about session length, while step-up is a different idea; dropping into `session.idleSeconds` with no code snippet leaves me unsure where it goes.
    - Rewrite: show `session: { idleSeconds: 3600 }` inside `kingsAuth({...})`.

## sign-in-methods.md

63. "Needs a mailer: For reset and verification"
    - Why: the table assumes I know why a mailer is sometimes needed.
    - Rewrite: "Email and password works without a mailer, but password reset and email checks need one."
64. "Which should I choose?" recommends KingsChat first for the Loveworld community and "Add passkeys so people who want the safest option can use it."
    - Why: KingsChat is not explained for outsiders, and there is no simple default for someone who just wants it working.
    - Rewrite: "If you are unsure, start with email and password. You can add other methods later without losing users."
65. "Company sign-in (SAML) | Staff of a company."
    - Why: SAML undefined at first use; the table gives "Staff of a company" as the benefit, which says nothing.
    - Rewrite: "Lets a business's employees sign in through their company login. You can skip this for now."
66. Stuck: no comparison of effort or what the user sees for each method.
    - Next step needed: a one-line description per method of what the person does.

## email-and-password.md

67. "KingsAuth hashes the password, checks it against known leaks, and slows down guessing."
    - Why: "hashes" and "known leaks" unexplained here.
    - Rewrite: "KingsAuth stores passwords in a scrambled form no one can read back, rejects passwords that appeared in public data leaks, and slows down anyone guessing."
68. Step 1 uses `import { consoleMailer } from "kingsauth/plugins"` and `email: { mailer: consoleMailer() }`.
    - Why: the code gives no hint that `consoleMailer` prints emails to the terminal only; the explanation sits in the "Before you start" bullet far above.
    - Rewrite: add a comment: `// prints emails to your terminal while you build; use a real mailer later.`
69. Step 4 uses `post(...)`, which is never defined.
    - Why: earlier code used `fetch`. A beginner will paste this and get "post is not defined".
    - Rewrite: define `post` once ("a small helper that sends JSON with fetch") or use `fetch` consistently.
70. "On /reset-password, read ?token= and then:" 
    - Why: how to read a query parameter, and what the email link looks like in development, are missing.
    - Rewrite: "The email contains a link ending in ?token=... Read it with `new URLSearchParams(location.search).get('token')`. With `consoleMailer`, the link is printed in your terminal."
71. "Optional: ask people to verify their email. Set `emailVerification: { sendOnSignUp: true, required: true }`."
    - Why: "verify" is not explained (why? what is the flow?) and there is no description of what the person sees.
    - Rewrite: "Email verification sends a link to confirm the person owns the address. With `required: true`, they cannot sign in until they click it."
72. "Sign-in answers the same way for a wrong email and a wrong password, so nobody can find out who has an account."
    - Why: good idea, but a user-facing "Wrong email or password" message is not stated, and a beginner may fight it.
    - Rewrite: "Show one message, such as 'Wrong email or password', whichever it was. That is on purpose."
73. "Passwords are hashed with argon2id on the host, not in WebAssembly."
    - Why: "argon2id", "host", "WebAssembly" are noise for the reader.
    - Rewrite: "Passwords are scrambled with a strong, slow method that is built for passwords."

## passkeys.md

74. "A passkey lets a person sign in with a fingerprint, a face or a device PIN. There is no password to type or steal."
    - Why: does not say how it works with their phone or laptop, which devices, or whether passkeys sync across devices. What if they lose the device?
    - Rewrite: "The person's phone or laptop makes a secret key tied to your site and unlocks it with their fingerprint, face or PIN. Many devices sync passkeys through the person's account, so a new phone can use them."
75. "Decide your `rpId` once. It is the domain passkeys belong to, such as `example.com`."
    - Why: "rpId" and "rpName" are cryptic (relying party). `localhost` during development is implied but not shown.
    - Rewrite: "rpId is your site's domain name, such as example.com (use localhost while you build). rpName is the name shown to the person when they create the passkey. Pick them carefully, because changing rpId later breaks existing passkeys."
76. Step 2 code: `PublicKeyCredential.parseCreationOptionsFromJSON(options)` and `credential.toJSON()`.
    - Why: browser API names appear without any word on what is happening or about browser support. Uses `post` again, undefined.
    - Rewrite: "These are built into modern browsers. Your code asks KingsAuth for a challenge, the browser asks the person to confirm, and your code sends the result back to prove it."
77. "It also checks the challenge, the origin and a counter."
    - Why: three undefined terms.
    - Rewrite: "It checks the answer matches the one-time request it just sent, that it came from your site, and that the passkey was not copied."
78. Stuck: "Test it: Sign in with another method, add a passkey..." 
    - Why: no mention that passkeys need a real or virtual authenticator, how to test on localhost, or what to do when the browser prompt does not appear.
    - Next step needed: a tip on browser developer tools' virtual authenticator, and a link to Troubleshooting.

## two-step-verification.md

79. "a code from an authenticator app, a backup code, or a passkey"
    - Why: "authenticator app" is not introduced (examples like Google Authenticator are missing).
    - Rewrite: "A code from an app on your phone such as Google Authenticator or 1Password. The app shows a new six-digit number every 30 seconds."
80. "Each person chooses to turn it on for their own account."
    - Why: conflicts with `twoFactor: { enabled: true }` in the auth file, which makes it sound global. Unclear what `enabled` does for the app versus the person.
    - Rewrite: "Setting enabled: true makes the feature available. Each person then opts in from your account page."
81. `twoFactor: { enabled: true, issuer: "My App" }`
    - Why: "issuer" is unexplained.
    - Rewrite: "issuer is the name that shows up in the person's authenticator app."
82. "Show them the secret or a QR code made from `uri`"
    - Why: how do I make a QR code? No library suggestion.
    - Rewrite: "Turn `uri` into a QR code with a library such as `qrcode`. Also show the `secret` as text for people who cannot scan."
83. "Show the ten backup codes once. Tell people to save them."
    - Why: what is a backup code for, and what happens if they lose both phone and codes? No recovery path.
    - Rewrite: "Backup codes are single-use codes for when the phone is lost. Each works once. If a person loses their phone and these codes, ask them to contact you; you can help with the admin API."
84. "if (body.twoFactorRequired) { await post(...)}" with `(await post(...)).json()`
    - Why: inconsistent: `post` was sometimes treated as returning the parsed body, sometimes a Response.
    - Rewrite: make the helper consistent.
85. "If you change `secret`, saved authenticator secrets can no longer be read."
    - Why: this changes what "secret" means for me. Here it is the app secret; a person may confuse it with the authenticator secret. Also a hidden hazard: nothing in Quickstart warns that changing the secret has consequences.
    - Rewrite: "If you ever change KINGSAUTH_SECRET, everyone's saved two-step setup stops working. Back it up. Rotating it has its own steps."

## oauth-providers.md

86. "Let people sign in with any provider that supports OAuth 2.0, such as Google or GitHub."
    - Why: OAuth is never explained. A newcomer does not know why this differs from "sign in with Google".
    - Rewrite: "OAuth is the standard behind 'Sign in with Google'. The person is sent to Google, approves, and returns to your app signed in. You never see their Google password."
87. Code sample: `authorizationURL`, `tokenURL`, `userInfoURL`, `scopes: ["openid", "email", "profile"]`
    - Why: none explained, and Google and GitHub, the very examples named, are not shown with real values.
    - Rewrite: add a real Google example, and say "scopes are the pieces of the person's profile you ask for."
88. "An app registered with the provider. You need its client ID and client secret."
    - Why: "registered", "client ID", "client secret" are assumed, with no pointer to where to do this.
    - Rewrite: "Create an app in the provider's developer console. It gives you a client ID (a public name) and a client secret (a private password). Never put the secret in browser code."
89. "Register this redirect address with the provider: `https://your-app.example/api/auth/callback/example`."
    - Why: "redirect address" and "callback address" appear under different names (glossary says callback address). What is `baseURL`? Not defined here.
    - Rewrite: "Tell the provider where to send people back after they approve. Use your app's address plus /api/auth/callback/ and the id you chose."
90. "Send people to `/api/auth/sign-in/oauth/example?callbackURL=/dashboard`."
    - Why: `callbackURL` here is a page in my app, but the previous step said "callback" for the provider's address. Same word, two meanings.
    - Rewrite: rename to "after sign-in, send them to the page in `callbackURL`."
91. "If the provider's email already has an account, you get `account_exists`. That is on purpose."
    - Why: what should my screen show? A beginner is left with a dead end.
    - Rewrite: "Show a message such as 'You already have an account with this email. Sign in the usual way, then connect Google from your account page.'"
92. "KingsAuth uses PKCE and a state value tied to the browser with a cookie... does not store [the access token]."
    - Why: PKCE, state, access token all undefined.
    - Rewrite: "KingsAuth adds protections so that nobody can hijack the sign-in. You do not need to do anything."

## permissions.md

93. "KingsAuth answers 'who may do what' as well as 'who is this'."
    - Why: first sentence is good, but the terms "authentication" and "authorization" are never named, and the next line is `auth.can(...)` with no setup.
    - Rewrite: add "Checking who someone is is called authentication. Checking what they may do is authorization."
94. "A church app: a zone with groups, groups with cells..."
    - Why: the whole page is built on a church hierarchy. An outsider has to translate it into their own app, and "zone", "cell" are unfamiliar.
    - Rewrite: start with a neutral example: "a company with departments and teams", then mention the church example.
95. "You need ... a mailer, because invitations go out by email."
    - Why: the mailer is a new concept here (it is defined a line later). Also permissions seems to require orgs, which a simple app may not want.
    - Rewrite: "If you only need app-wide roles such as admin, skip organizations and jump to step 4."
96. "A **permission** is one thing a person may do, written `resource:action`"
    - Why: abstract. The reader meets `"unit:*"`, `"*"` and `org:read` in the next block, wildcards never explained.
    - Rewrite: "`attendance:write` means 'may write attendance records'. A star means everything: `attendance:*` is every attendance action, and `*` alone is everything."
97. `creatorRole: "pastor"` and "from your screens, calls `POST /api/auth/org/create`"
    - Why: "creatorRole" is not explained, and the first full permission listing mixes organizations, API keys and roles in one block.
    - Rewrite: "creatorRole is the role given to whoever creates an organization."
98. "Run `npx kingsauth migrate` once; the tables for organizations and keys come with it."
    - Why: "once" is wrong: you must run it again after enabling features. Not clear whether running it earlier already covered this.
    - Rewrite: "Run `npx kingsauth migrate` again now, because these features need new tables."
99. "Units go inside it and inside each other: `POST /org/unit/create` with `{ orgId, name: "Group 1" }`, then `{ orgId, parentId: group1, name: "Cell A" }`."
    - Why: `group1` is a variable never defined; routes lack the `/api/auth` prefix here, which the Quickstart used. How do I get `orgId` back?
    - Rewrite: "The answer contains the new unit's id. Use it as parentId when you make a child unit. All routes start with /api/auth."
100. "emails a link to your `organizations.invitationPage`."
     - Why: `invitationPage` is a config key never shown in the config snippet above. I would not know to set it.
     - Rewrite: show it in the config, with an example value `"/accept-invite"`.
101. "Nobody can give a role stronger than their own, and the zone always keeps at least one pastor."
     - Why: stated as a magic fact; "stronger" is undefined, and it is the first use of "zone" as a general term.
     - Rewrite: "People cannot hand out a role with more powers than they have, and an organization can never be left with no top-level person."
102. "Without `orgId`, `auth.can` checks the user's app-wide role, set with `auth.setRole(userId, "reporter")`."
     - Why: introduces a second kind of role (app-wide) with no explanation of when to use it, and `setRole` appears for the first time here.
     - Rewrite: "An app-wide role belongs to the person across your whole app, not to one organization. Use it for things like 'site admin'."
103. "Rules that depend on the thing being changed ... go in a policy function. It is asked after roles, on every check:" with `resource.lockedAt`
     - Why: where `resource` comes from is unclear (the earlier `auth.can` call had no resource argument). "Returns nothing" meaning "no opinion" is implicit.
     - Rewrite: show how to pass the resource into `auth.can` and say "return nothing to let the normal role check decide."
104. "Each decision and its reason goes to the audit log (`GET /api/auth/admin/audit?type=policy.deny`)."
     - Why: "audit log" and admin route requirements unexplained, and who can call that admin route?
     - Rewrite: "KingsAuth keeps a record of every decision. Only admins can read it; see Admin API."
105. "A leader makes an organization key from your settings screen with `POST /api/auth/api-key/create` ..., after confirming it is them."
     - Why: "after confirming it is them" is the step-up idea, never linked. API key purpose is only shown at the end.
     - Rewrite: "A script cannot sign in, so give it an API key. The leader asks for one (they must confirm with their password first, see step-up). Show the key once; it cannot be shown again."
106. "Your policy function can allow or deny anything, except that it cannot let in a banned user or reach past an API key's list."
     - Why: "banned user" suddenly appears. How do I ban someone? Not in these pages.
     - Rewrite: link the page that explains banning, or leave this out.
107. "A role on a unit counts in every unit below it. App-wide roles do not reach into organizations."
     - Why: repeated twice on the page (here and in Behind the scenes), while the second fact is a surprise and unexplained.
     - Rewrite: say it once, with a tiny example, and explain the second one separately.
108. The permissions page is the longest and has six steps with more than a dozen new concepts. A beginner is stuck in the middle with no way to stop at a "simple" version.
     - Next step needed: a short "Simplest version" at the top: two roles, `admin` and `user`, `auth.setRole`, and one `auth.can` check.

## protect-routes.md

109. "You protect a route by asking KingsAuth who is calling, then who may do what."
     - Why: "route" for the web address, "API route" and "page" are mixed. Pages (the title promises) are not actually covered: only API routes.
     - Rewrite: add a short example for protecting a page (redirect to sign-in) or retitle.
110. "Please sign in" with status 401, then `403`
     - Why: 401 versus 403 is never explained.
     - Rewrite: "401 means 'I do not know who you are.' 403 means 'I know you, but you may not do this.'"
111. Step 2: `auth.can(user, "post:delete")` 
     - Why: where `"post:delete"` came from is only explained on the other page, and this works only after roles are configured; first-time reader may try it with no roles and get false for everything.
     - Rewrite: "This needs roles set up first. See Teams and permissions. Without it, can() answers no."
112. Step 3: `{ orgId }` is used with no definition on this page.
     - Rewrite: "orgId is the id of the organization the key belongs to."
113. "Routes that change a password, delete an account or send money answer `403 step_up_required`. Your screen asks for the password, a code or a passkey, then tries again."
     - Why: no routes or code shown for "asks ... then tries again". The step-up route is only named in Troubleshooting (`POST /step-up`), so this page leaves me stuck.
     - Rewrite: add a three-line example that posts to `/api/auth/step-up` and repeats the original request.
114. Stuck: no mention of protecting a page in the front end (client-side redirect), middleware, or Next.js `redirect()`.

## going-live.md

115. "Set the three values ... `DATABASE_URL`, `KINGSAUTH_SECRET` (make one with `npx kingsauth secret`) and `KINGSAUTH_URL`"
     - Why: "in your production environment" assumes I know how to set environment variables on my host.
     - Rewrite: "Add them in your hosting provider's settings, in the part called Environment variables."
116. "Check `trustedOrigins`. It must list exactly the addresses your screens post from."
     - Why: "trustedOrigins" appears here for the first time with no explanation and `exactly` is scary. Where is it set? What does "origin" look like (`https://app.example.com`, no trailing slash)?
     - Rewrite: "trustedOrigins is the list of websites allowed to send sign-in requests. Put your site's address in it, like https://app.example.com, with no path and no slash at the end."
117. "Bring a real mailer. Replace `consoleMailer()` with Resend or SMTP"
     - Why: no snippet, no link to the plugin page, and "Resend" and "SMTP" are undefined.
     - Rewrite: "Use a service that really sends email, such as Resend, or your own mail server (SMTP). See Email for the code."
118. "On serverless platforms, set `maintenance: false` and call `auth.maintain()` from a schedule."
     - Why: "serverless", "maintenance" and "from a schedule" (a cron job?) are all undefined, and there is no description of what maintenance does.
     - Rewrite: "KingsAuth cleans up old sessions and codes once an hour. On hosts that do not keep a server running, such as Vercel, turn the automatic job off and call auth.maintain() from a scheduled task (a cron job)."
119. "Wallets only: use test networks only until the audit is done, keep `KINGSAUTH_WALLET_KEY` apart from the secret"
     - Why: "audit" here means which audit? A non-wallet reader should be told to skip this.
     - Rewrite: "If you do not use wallets, skip this step."
120. "Turn on what protects people: ... and user data tools if your people expect them."
     - Why: "expect them" is vague (is this a legal duty?).
     - Rewrite: "If your people live in places with privacy laws, such as the EU, let them export or delete their data."
121. "Test it: Run `npx kingsauth doctor --strict` against the production environment. It exits with `0`..."
     - Why: "exits with 0" is assumed knowledge, and how to run it "against production" is not shown.
     - Rewrite: "Run it with your production values loaded. If everything is fine it prints no errors."
122. "KingsAuth refuses to start without a database, a secret of at least 32 characters"
     - Why: the 32-character rule appears for the first time here, never in the Quickstart, so developers who made a short secret by hand hit it.
     - Rewrite: mention the length in the Quickstart where the secret is introduced.

## troubleshooting.md

123. "`403 origin_not_trusted` on a `POST` | The request has no `Origin` header, or it is not in `trustedOrigins`."
     - Why: I never learned what `Origin` is. The fix mentions `curl -H` but not the common browser case, such as running on port 3001 while config says 3000.
     - Rewrite: "The website sending the request is not on your allowed list. Open your auth file and add its exact address (including the port) to trustedOrigins."
124. "Signed in, but `session` is empty on the server | The cookie did not reach your server."
     - Why: why would it not? "across origins" is jargon.
     - Rewrite: "Check three things: your page and server share the same site address, you pass the request's headers to getSession, and if your page is on a different address from your server, you send `credentials: 'include'`."
125. "`429 rate_limited` | Too many tries. | Wait for `retry-after` seconds."
     - Why: "retry-after" is a header; not stated.
     - Rewrite: "The response header Retry-After says how many seconds to wait."
126. "`account_exists` after OAuth or KingsChat | ... Sign in the usual way, then connect the provider from the account page."
     - Why: a repeat of the oauth dead end with only half a path. Which route connects an account?
     - Rewrite: link to the route.
127. "Passkeys stopped working after a change | The `rpId` changed."
     - Why: fine, but the table lacks the most common beginner problems: "database does not exist", "port already in use", "cookie not set on localhost over http", "the migrate command cannot connect".
     - Next step needed: add those.
128. "Copy the page you are on with **Copy as Markdown** and paste it to your AI assistant"
     - Why: assumes I use an AI assistant; no human support path (community, issues).
     - Rewrite: add a link to where a person can ask.

## glossary.md

129. "**Handler** | The one function that receives every request under `/api/auth` and answers it."
     - Why: "request" is not defined, and handler is not tied to `auth.handler`.
     - Rewrite: "The function KingsAuth gives you as `auth.handler`. Your server passes every web request that starts with /api/auth to it."
130. "**Cookie** | A small note the browser keeps and sends back."
     - Why: fine, but the glossary lacks key words used all over the docs: **authentication**, **authorization**, **hash**, **route**, **framework**, **middleware**, **origin**, **token**, **PKCE**, **client ID / secret**, **migration**, **adapter** (present), **argon2id**, **rate limit**, **serverless**, **WebAuthn**, **WebAssembly**, **Postgres**, **QR**, **TOTP**, **JSON**.
     - Rewrite: add entries, for example "**Hash**: a one-way scramble of a value. You can check a match, but you cannot get the original back."
131. "**OAuth** | A standard way to sign in with an account from another service."
     - Why: no mention that this is what "Sign in with Google" is.
     - Rewrite: "The standard behind buttons such as 'Sign in with Google'."
132. "**Trusted origin** | An address you allow to send requests to your routes."
     - Why: "origin" is not defined, and the entry is the first time I learn how to think about it.
     - Rewrite: "A website address (like https://app.example.com) that is allowed to send sign-in requests. Requests from other sites are refused."
133. "**Session key** | A key that lets your app send from a wallet..."
     - Why: confusable with "session" and "API key".
     - Rewrite: add "Not related to sign-in sessions."
134. Terms that are in the glossary but the docs never link to it on first use. A reader must know to come here.
     - Rewrite: add a note at the top of each page "Unfamiliar word? See the Glossary", or link the first use.

## faq.md

135. "Next.js, Express, NestJS, Hono, SvelteKit, Nuxt, Astro and plain Node. Any server that can pass a web request to a function will work."
     - Why: "pass a web request to a function" is not obvious to a newcomer.
     - Rewrite: "If you use something else, ask your AI assistant to follow the plain Node guide."
136. "KingsAuth never sends user data to us."
     - Why: "us" is unclear (who?), and it conflicts with the hosted wallet service, which uses a project key. Is anything sent when wallets are on?
     - Rewrite: "Your user data stays in your database. The optional wallet service sees only usage counts, not user data."
137. "Always handle a user with no email. Show their name instead."
     - Why: no code, and email-only features (reset) would break for those users. How do I know whether a user has an email?
     - Rewrite: "Check if user.email is null. If so, show user.name, and skip email features for that person."
138. "Because a provider might not have checked that the person owns that address."
     - Why: the attack is too compressed for a beginner.
     - Rewrite: "Imagine someone makes an account at another provider using your email address without proving it is theirs. If KingsAuth joined accounts by email, that person could get into your account."
139. "They recover the wallet using the server's part and the backup."
     - Why: a mismatch with the three-part story: where is the second part? "the server's part" and "the backup" are referenced without introduction here.
     - Rewrite: "The wallet needs two of its three pieces. If the phone is lost, your server's piece and the person's backup together bring it back."
140. "Missing questions: how do I do X without a database?, is it production ready?, do I need HTTPS locally?, what if I use my own login already?, how do I migrate existing users?"
     - Why: these are the first real beginner worries; the FAQ answers none of them.
     - Rewrite: add short answers or links.

## security-model.md

141. "Session tokens | Only as a keyed hash. A copy of your database cannot sign anyone in."
     - Why: "keyed hash" is jargon, "session token" undefined.
     - Rewrite: "Session tokens are stored scrambled with your secret mixed in, so a stolen copy of the database is useless for signing in."
142. "Passwords | Hashed with argon2id, a slow method built for passwords."
     - Why: "hashed" again with no definition.
     - Rewrite: "Passwords are scrambled with a deliberately slow method that makes guessing expensive."
143. "Passkeys | Only the public half. The private half never leaves the person's device."
     - Why: "public half" and "private half" are cryptography jargon for a beginner.
     - Rewrite: "Your server keeps a lock; only the person's device has the key. The key never leaves the device."
144. "Weak and leaked passwords... Only a short, unreadable fragment of the password's hash is sent."
     - Why: who is it sent to? A beginner may worry about leaking passwords.
     - Rewrite: "KingsAuth asks a public leak-checking service whether a password is known, sending only a tiny piece that cannot reveal the password."
145. "Forged requests. Every `POST` must come from an origin you list in `trustedOrigins`."
     - Why: the term "CSRF" is not mentioned, so anyone searching cannot connect it, and "forged request" is unexplained.
     - Rewrite: "Another website cannot trick a signed-in person's browser into acting on your app, because only your listed sites can send requests."
146. "Run your database on a private network and keep backups."
     - Why: no how-to, no pointer.
     - Rewrite: "Do not open your database to the whole internet. Most database hosts let you limit access to your server only."
147. "It is the short version of the threat model" linking `phase-0/threat-model.md`
     - Why: "threat model" is undefined, and a link into a "phase-0" folder points a newcomer at internal project material.
     - Rewrite: "For the long, technical version, see the threat model."
148. Stuck: the security model lists what KingsAuth does but gives no "what can still go wrong" for a beginner (XSS, leaked env vars).

## nextjs.md

149. "You need one file that makes `auth`, and one route file that hands every request under `/api/auth` to it."
     - Why: "makes `auth`" is odd phrasing.
     - Rewrite: "You need two small files: one that sets up KingsAuth, and one route that passes requests to it."
150. "A complete app that does all of this is in the repository: `apps/next/web`... Read `apps/next/web/lib/auth.ts`..."
     - Why: refers to a repository I have not been told about. A reader who installed from npm has no `apps/` folder.
     - Rewrite: "A full example is in our GitHub repository" and give a link, or remove it.
151. "With the App Router" / "Next.js on version 14 or later"
     - Why: no help if my app uses the older Pages Router. Not stated whether it works there.
     - Rewrite: "This page covers the App Router. If you use the Pages Router, see ..." or say it is not supported.
152. "Use the Node.js runtime: KingsAuth hashes passwords on the host and talks to Postgres." and `export const runtime = "nodejs"`
     - Why: "runtime", "on the host" unexplained; edge runtime is not named.
     - Rewrite: "Next.js can run code in two environments. KingsAuth needs the standard Node.js one, so we ask for it by name."
153. `max: 3` in `new pg.Pool({ ..., max: 3 })` and "Keep the pool small: each serverless function instance opens its own."
     - Why: "pool" and "serverless function instance" are unexplained, and `max: 3` seems arbitrary.
     - Rewrite: "A pool is a set of open database connections. On Vercel many copies of your app run at once, so keep each copy to a few connections."
154. "The dashboard builds `auth` the first time a request needs it, rather than when the file is loaded..."
     - Why: "the dashboard" appears out of nowhere in a getting-started page, and the page just showed a different pattern.
     - Rewrite: delete this paragraph, or move it to the repository example note.
155. "A page that reads the session is rendered for each request. Next.js does that by itself once you call `headers()`."
     - Why: "rendered for each request" and "dynamic rendering" are not explained. A beginner will worry about performance.
     - Rewrite: "Because the page depends on who is asking, Next.js builds it fresh each time instead of saving a copy. You do not need to do anything."
156. "Keep `kingsauth` out of the bundle... `serverExternalPackages: ["kingsauth", "pg"]`"
     - Why: "bundle" is jargon and the sentence appears under "Before you deploy to Vercel" but is likely needed in local dev too. No code showing the whole file.
     - Rewrite: show the whole `next.config.ts` and say "Do this even for local development if you see an error about engine.wasm."
157. "`.next/server/app/api/auth/[...all]/route.js.nft.json` should list `kingsauth/dist/engine.wasm`... add it with `outputFileTracingIncludes`."
     - Why: very advanced, and `.nft.json`, `outputFileTracingIncludes` are unexplained.
     - Rewrite: "If the deployed app says it cannot find engine.wasm, add this setting: (snippet)."
158. "Leave out what you do not use. `wallet.wasm` is 8 MB ... A sign-in only app does not need it in its function."
     - Why: no instruction on how to leave it out. A reader is left unsure whether they must do something.
     - Rewrite: "It is only loaded if you turn on wallets, so there is nothing to do."
159. "The example app lives inside this repository, where `kingsauth` is a linked workspace package... Its `next.config.ts` has one extra step for that case."
     - Why: internal project detail leaking into a user page; confuses.
     - Rewrite: remove.
160. "Next, sign up with the `curl` command in the [Quickstart](setup.md#5-test-it-sign-up-and-sign-in)."
     - Why: nothing shows how to add a sign-in form in Next.js. The Next.js page ends with a server component and no client component with a form, the most common beginner need (`"use client"`, `useState`).
     - Next step needed: a short sign-in form example in a client component.

## Places where I got stuck with no next step

- No Postgres? Installation and Quickstart both require it but never show how to get one (items 26, 39).
- Quickstart `init` fails or asks for something unexpected: no "what you should see" output is shown (item 44).
- After curl works, there is no working copy-paste sign-in page that I can run in a browser (items 49, 51, 160).
- `post(...)` is used in email-and-password, passkeys, two-step verification but is never defined (items 69, 76, 84).
- `account_exists` leaves the screen with no wording or route for the next step (items 91, 126).
- Step-up: described in three places but no route example shows how to confirm and retry (items 61, 113).
- Permissions: no simple path for "just an admin and normal users" (item 108).
- Config keys such as `invitationPage`, `trustedOrigins`, `ipAddress.headers` are used before they are explained (items 47, 100, 116).
- Pages and links such as `config.md`, `routes.md`, `errors.md`, `kingschat.md`, `postgres.md`, `packages.md` are referenced as the real answer for key questions, but a reader who stays on the reviewed pages cannot continue (e.g. the secret, the database, errors).
- Lost two-step phone and backup codes: no recovery path (item 83).

## Landing page items that jump ahead without explaining

- Wallets, seed phrase, USDC, Base Sepolia, Espees, network fees, smart wallets, session keys (items 1, 6, 13, 14, 15, 18).
- SAML, SCIM, OpenID Connect, Security watch, Enterprise add-on (items 9, 10).
- Handler, framework, "request in, response out" (item 8).
- Hashes, argon2id, audit log, session tokens in "Security, in plain words" (item 17).
- Projects, keys, kill switch in the hosted dashboard (item 16).
- The AUTH.TS sample enables everything at once (item 12).
