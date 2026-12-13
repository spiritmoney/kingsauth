# Founder review of KingsAuth landing page and docs

## What I understood (three sentences)
KingsAuth looks like a toolkit that your developers install into your app so people can sign in (with KingsChat, email, fingerprint and so on), belong to teams, and optionally hold a digital wallet. The toolkit itself is free, and only wallet transactions on a hosted service cost money: free up to 1,000 a month per app, then $29 a month per app plus half a cent per extra transaction, though payments are not switched on yet. I could not tell who on my team has to do the work, how long it really takes, or whether this fits a small organization with no developers.

## Items (ordered by file)

### landing.txt
1. "Add sign-in, user accounts, teams and wallets to your app in minutes." Who adds it? A non-developer cannot. Rewrite: "Your developer can add sign-in, user accounts, teams and wallets to your app in an afternoon. No developer on your team? Ask whoever built your app to read the Quickstart."
2. "RUN THIS IN YOUR APP'S FOLDER. IT FINDS YOUR FRAMEWORK AND SETS EVERYTHING UP." Folder, framework and "sets up" are developer words, and I do not know what gets changed. Rewrite: "Your developer types this one line in the project. It looks at how your app is built and adds the sign-in pieces for you."
3. "Terminal / AI prompt / llms.txt" tabs. Three unexplained choices. Rewrite: "Three ways to start: type a command, paste a ready-made request into an AI assistant, or give an AI assistant our guide file."
4. "Wallets for every user: A wallet for each person, with no seed phrase to lose." "Seed phrase" is never explained here. Rewrite: "Each person gets a wallet for digital money, without the 12 secret words other wallets make them write down."
5. "Balance 12.50 USDC, Network Base Sepolia." Mock screen with unexplained names. I do not know what USDC or Base Sepolia are, or that this is play money. Rewrite: "Example: 12.50 in a practice coin on a practice network. No real money."
6. "Organizations, roles and API keys, plus a rule you write for who may do what." Three terms and a vague "rule you write". Rewrite: "Groups of people, such as a church zone or a company, each with roles like owner or viewer. Your developer can also set exact rules about who may do what."
7. "Works with any framework ... One handler: request in, response out." Pure developer language. Rewrite: "Works with the tools most web developers already use. Your developer will know the names on this list."
8. "Company sign-in: SAML, SCIM, OpenID Connect." Three acronyms in the picture. Rewrite: "Company staff sign in with the work account they already have, and their list of people stays up to date automatically."
9. "Security watch: Blocked sign-in Lagos". Looks like it watches locations, which raises a privacy worry I cannot resolve. Rewrite: "Your team sees suspicious sign-in attempts and new devices, so you can act. The place shown is a rough guess from the connection."
10. "Deleted after a grace period you choose." Grace period never explained. Rewrite: "The account is removed after a waiting time you set, such as 14 days, so a person can change their mind."
11. "You describe what you want in one file. KingsAuth does the rest, on your own server." "Own server" assumes I have one. Rewrite: "Your developer lists the features you want in one file. It all runs where your app already runs, not on our computers."
12. "Postgres, with Prisma, Drizzle or TypeORM if you use them." Unexplained names. Rewrite: "Your user list is kept in a standard database called Postgres. If you do not have one, your developer will need to set one up."
13. "Enterprise add-on / Wallets" under ADD-ONS. Does the enterprise add-on cost extra? Not stated anywhere. Rewrite: "Company sign-in and Security watch are in an add-on package. Price: free" (or the real price).
14. "Smart wallets. Each wallet is an account that can follow rules you set." Vague. Rewrite: "Wallets with built-in limits, for example 'no more than 50 a day'."
15. "Network fees paid for users. Your app can cover fees so people never need extra coins." Fees for what? Rewrite: "Every payment on a blockchain carries a small fee. Your app can pay it so your members never have to buy anything first."
16. "Session keys and fees in tokens" (Pro plan). Not understandable. Rewrite: "Let your app send small payments for a person without asking each time, up to a limit they approved once. Let people pay fees in the same coin they hold."
17. "Wallets run on test networks today." Confusing next to the $29 plan. Can I use this with real money? Rewrite: "Wallets work only with practice coins today. Real money will be switched on after an independent security check."
18. "Wallets that facilitate Espees transactions come with the Espees network's test network." Circular and awkward. Rewrite: "Wallets for Espees will arrive once the Espees practice network opens."
19. "The wallet's key is split into three parts... Any two can approve a payment." Good idea, but "key" is undefined here. Rewrite: "A wallet is protected by a secret. We split that secret into three pieces kept in three places. Any two pieces together can approve a payment."
20. "Sealed in your database / Sealed by a passkey or a file". "Sealed" is not defined. Rewrite: "Locked and stored in your database / Locked with the person's fingerprint or face, or saved in a protected file."
21. "TRANSACTIONS 412 / 1,000 ... STATUS On". "Status On" of what? Rewrite: "Status: running normally."
22. "Kill switch: Stop a project's wallet sends at once". Who may press it? Can a stranger? Rewrite: "An emergency stop. Only project owners can press it, and it stops all payments from that app until you turn it back on."
23. "Session tokens, codes and links are stored only as hashes." "Hashes" is not explained. Rewrite: "We keep only a scrambled fingerprint of these, not the thing itself, so a stolen copy of your records cannot be used to get in."
24. "Passwords are hashed with argon2id". Rewrite: "Passwords are scrambled with a strong, slow method that makes guessing very costly."
25. "KingsAuth never joins two accounts because the emails look the same." Reason not given. Rewrite: "If two sign-ins share an email, we do not merge them automatically, because that could let a stranger take over someone's account."
26. "Every change on record: audit log you can read and forward." "Forward" to where? Rewrite: "Sign-ins, role changes and payments are written to a record you can read and send to your own monitoring tools."
27. "Plans: The library is free. Plans cover wallet transactions on the hosted service." "Library" and "hosted service" are not defined, and I cannot tell what is hosted by whom. Rewrite: "The software is free. You pay only if you use our hosted payment counting for wallets: free for 1,000 payments a month, then a monthly plan."
28. "Pro, PAYMENTS NOT LIVE YET, $29 a month for each project". Can I buy it or not, and what is a "project"? Rewrite: "Pro: $29 a month for each app. You cannot buy it yet; sign-up for payments opens later."
29. "1,000 transactions included, then $0.005 each". Hard to picture the monthly bill. Rewrite: "Example: 3,000 payments in a month costs $29 plus $10 = $39."
30. FAQ list "What does it cost?" is a question with no visible answer. Minor, but the answers should be on the page.
31. Footer "v0.1.0", header "MVP is here". Is this safe for a real organization today? Rewrite: "Early release. Sign-in is ready to use; wallets are for practice only."

### README.md
32. "It runs on your own server, keeps user data in your own Postgres database, and works with any framework." Three jargon items in one sentence. Rewrite: "It runs inside your own app, stores your members' details in your own database, and fits however your app was built."
33. "That one command finds your framework, writes your auth file and connects KingsAuth to your app." "Auth file" never defined. Rewrite: "That one command looks at how your app is built, then creates a settings file for sign-in and connects it to your app."
34. "Other OAuth providers. Add any sign-in provider that uses OAuth 2.0." Rewrite: "Other sign-in options. Let people sign in with accounts from services such as Google."
35. "Passkeys. Sign in with a fingerprint, a face or a device PIN." Fine, but "Two-step verification... Ask for a second step when it matters" does not say what the step is. Rewrite: "Ask for a second proof, such as a code from a phone app, before sensitive actions."
36. "Teams and permissions... your own rules for who may do what." Same vagueness. Rewrite: "Groups of people with roles, plus rules you can add yourself."
37. Diagram: "Your own routes ask KingsAuth 'who is this?' and 'may they?'" "Routes" never explained. Rewrite: "Your app's pages ask KingsAuth two things: who is this person, and are they allowed here?"
38. "Your screens call routes under /api/auth." Rewrite: "Your sign-in screens send their requests to a set address in your app, which KingsAuth answers."
39. "Quickstart ... about ten minutes." For whom? A developer? Rewrite: "About ten minutes for a developer. Not for non-technical readers."
40. "Every page has a Markdown copy." Rewrite: "Every page can be copied as plain text to paste into an AI assistant."
41. Intro never says whether you need a developer, or how this suits a small organization with no engineers.

### plans.md
42. "The KingsAuth library is free to use." "Library" undefined. Rewrite: "The KingsAuth software is free."
43. "Network fees paid for users, fees in tokens, session keys: No / Yes". Three unexplained features in one row. Rewrite as three rows, each with a one-line meaning.
44. "A wallet transaction is a send, a session key's send or setup, or a smart wallet operation handed to the network." Unreadable. Rewrite: "Each time money is sent from a wallet, or a wallet's payment permission is set up, it counts once. Creating a wallet, recovering one and failed tries do not count."
45. "New sends from that project wait until next month or until you upgrade." Rewrite: "Once you pass 1,000, new payments pause until the next month or until you upgrade. Everything else, such as seeing balances, keeps working."
46. "Extra transactions go on the next invoice." Is there an invoice if payments are not live? Rewrite: "Once payments open, extra transactions are added to your next monthly bill."
47. "Payments are not live yet." No date allowed, but the reader needs to know what to do: Rewrite: "Pro cannot be bought yet. For now every project uses the free plan, and nothing is charged."
48. Never says what happens above 1,000 on Free in terms of customers. I cannot judge whether 1,000 is plenty for a church zone.

### security-model.md
49. "Only as a keyed hash. A copy of your database cannot sign anyone in." "Keyed hash" undefined. Rewrite: "Only a scrambled version is kept, locked with a secret only your server holds."
50. "Passkeys: Only the public half. The private half never leaves the person's device." Rewrite: "Only a lock is kept on the server. The matching key stays on the person's phone or computer."
51. "Only a short, unreadable fragment of the password's hash is sent, never the password." Rewrite: "To check whether a password has leaked, we send a tiny scrambled piece of it, never the password itself."
52. "Every POST must come from an origin you list in trustedOrigins." Rewrite: "Requests are accepted only from websites you list as trusted, which stops fake pages from acting for your members."
53. "Account takeover by email." Rewrite: "Stopping someone from taking over an account by using the same email on another service."
54. "Keep KINGSAUTH_SECRET private, and never put it in front-end code." I cannot act or explain this. Rewrite: "Your developer must keep one master password for KingsAuth secret and never place it in the part of your app that visitors can see. A built-in check warns them if they do."
55. "Run your database on a private network and keep backups. Use HTTPS in production." Rewrite: "Ask your developer to confirm three things: the database is not open to the internet, it is backed up, and your site address starts with https."
56. "until an outside audit of the key-splitting library is done." Rewrite: "until independent experts have checked how we split wallet secrets."
57. "short version of the threat model" with no explanation of "threat model". Rewrite: "the full list of what we protect against."

### wallets-explained.md
58. Code line `client.wallet.create({ chain: "base-sepolia", backup: { kind: "prf" } })` appears on a page for explaining. "prf" is nonsense to me. Rewrite: move code below and add a sentence: "Your developer makes a wallet with one line of code."
59. "Give every user a wallet for Espees and other tokens". "Tokens" undefined. Rewrite: "digital coins".
60. "Sending needs the device and your server. A lost phone is replaced using your server and the backup. The wallet keeps its address." Who holds the backup, and what must a member do? Rewrite: "If someone loses their phone, they set up a new one using the backup they saved earlier, and the wallet and its address stay the same."
61. "The whole key never exists in one place. Not even while signing." Claim without explanation. Rewrite: "The full secret is never put together, not even when a payment is approved."
62. "People use their passkey or a backup file instead." What do I tell a member who loses the backup file? Rewrite: add "If someone loses both their phone and their backup, the wallet cannot be recovered."
63. "A smart wallet ... let your app act within limits the person approves." Rewrite: "Smart wallets can carry spending limits and can let your app send small payments for a person within a limit they approved."
64. "It does not own any contract on the blockchain. Every contract a wallet uses was written, audited and deployed by others." "Contract" and "blockchain" undefined; reassurance unclear. Rewrite: "We do not run any of the programs on the blockchain. The ones wallets rely on were built and checked by other well-known teams."
65. "KingsAuth does not hold anyone's funds." Then who is responsible if money is lost? Not answered.

### privacy.md
66. "People have rights over their user data." Which law? Founder in an unknown country cannot tell if this covers legal duties. Rewrite: "This helps you meet privacy rules such as GDPR, but you remain responsible for the rules in your country."
67. `privacy: { enabled: true, deleteGraceDays: 14, consentPurposes: [...] }`. "deleteGraceDays" and "consentPurposes" unexplained. Rewrite: "In plain words: switch on, wait 14 days before deleting, and list what people can agree to, such as marketing."
68. "This is part of the core package." Rewrite: "No extra purchase or add-on needed."
69. "Export and deletion ask the person to confirm again (step-up), so a stolen session cannot take a copy." Rewrite: "Before sending or deleting data, we ask the person to confirm again, so someone using a borrowed phone cannot take it."
70. "Make sure maintenance runs, because deletions happen when auth.maintain() runs." I cannot act on this. Rewrite: "Ask your developer to make sure the nightly cleanup is switched on. Without it, deletions never happen."
71. "Your own copies, such as logs and backups, are yours to remove." Legal risk, no guidance. Rewrite: "Copies you made, such as backups, are not deleted automatically. You need a plan to remove those too."
72. Headings "What you'll build / Test it / Behind the scenes" suit developers. A founder wants "What it does for you" and "What you decide".

### dashboard.md
73. "It never holds keys or funds, and it never sees your users." "Keys" here is ambiguous (wallet keys or API keys?). Rewrite: "The dashboard never touches wallet secrets, money, or your members' details."
74. "It manages what KingsAuth hosts for you." Which things are hosted? Not defined. Rewrite: "KingsAuth the software runs on your side. We host only one thing: the counter and plan for wallet payments. The dashboard is where you manage that."
75. "Put it in your server's environment as KINGSAUTH_PROJECT_KEY." Rewrite: "Give the key to your developer. They store it as a secret setting on your server. Do not email or chat it around."
76. "A first-time checklist shows what to do next." Fine, but "Create a project. Name it after your app." What is a project? Not defined until another page. Rewrite: add "A project is one app you run."
77. "Each project has a KingsAuth organization as its team. Roles are owner, admin, developer and viewer." What can each role do? Rewrite: add a table of what each role may do.
78. "Run npx kingsauth doctor ... Make a wallet transaction, then watch Overview count it." Not actionable for a non-developer.
79. "Overview | ... status". "Status" of what? Rewrite: "whether payments are on or paused."

### projects-and-keys.md
80. "Your server uses the key to tell the wallet service which project it is." Rewrite: "The key is like a staff badge. Your app shows it to our service so we know which app is asking."
81. `KINGSAUTH_PROJECT_KEY=kwp_...` and "wallets.projectKey / entitlementUrl". Code with no explanation of "entitlementUrl". Rewrite: "Your developer pastes the key and our service address into your settings."
82. "a spare key ready for changeovers." Unclear. Rewrite: "a second key so you can swap keys without downtime."
83. "Run npx kingsauth migrate once. It adds the tables for the plan and for usage waiting to be counted." Rewrite: "Your developer runs one command that prepares your database to store plan and usage details."
84. "Keep the key on the server only. If a key is lost, make a new one. The old one stops working at once." Is a "lost" key the same as a "leaked" key? Rewrite: "If a key may have leaked, revoke it right away and make a new one. If you simply lose it, make a new one too, because it cannot be shown again."
85. "A project can have up to 20 added keys." Why would I need 20? minor.
86. "kill switch ... stops new wallet sends until it is turned back on". Who can turn it back on? Not said.

### usage-and-plans.md
87. "Every project starts free with 1,000 wallet transactions a month." Same as plans: no sense of scale. Rewrite: add a sentence such as "1,000 is about 33 payments a day."
88. "When Pro is live, choose Upgrade to Pro. You pick a currency and get a checkout address." Currency of what? Checkout address of what? Sounds like crypto payment only. Rewrite: "You choose how to pay, for example card or a digital coin, and we take you to a payment page. [State which options exist.]"
89. "Your server reports usage in small signed batches." Rewrite: "Your app sends us counts of payments in small, verified groups."
90. "If the wallet service is down, usage waits and is sent later. A send is never held up for the service." Rewrite: "If our service is unreachable, your members can still send; we count later."
91. "error quota_reached" Rewrite: "Your developer will see a message called quota_reached. Your members will see whatever message your developer chooses, so ask them to write a friendly one."
92. "A project that has made at least one wallet transaction" is listed under "Before you start", yet you need to make a transaction before reading usage, with wallets on test networks. Circular for a beginner.

### going-live.md
93. "Set the three values ... DATABASE_URL, KINGSAUTH_SECRET, KINGSAUTH_URL". Rewrite: "Your developer sets three settings: where your database is, a long secret password KingsAuth uses, and your website address."
94. "Check trustedOrigins. It must list exactly the addresses your screens post from." Rewrite: "List every website address that is allowed to talk to KingsAuth."
95. "Bring a real mailer. Replace consoleMailer() with Resend or SMTP". For me: "mailer" must be bought? Cost unknown. Rewrite: "KingsAuth does not send email. You need an email-sending service (some are free for small volumes). Until you add one, emails are only printed in a developer's screen."
96. "On serverless platforms, set maintenance: false and call auth.maintain() from a schedule." Rewrite: "Ask your developer; the cleanup job needs to run on a schedule, and how depends on where your app is hosted."
97. "Wallets only: use test networks only until the audit is done, keep KINGSAUTH_WALLET_KEY apart from the secret". Rewrite: "If you use wallets, stay on practice networks and store the wallet master secret in a different safe place from the other secret."
98. "Run npx kingsauth doctor --strict... exits with 0". Rewrite: "Your developer runs a built-in check. It says 'pass' when everything is ready."
99. "KingsAuth refuses to start without ... a secret of at least 32 characters". Rewrite: "The app will not start unless the setup is safe."
100. No "who does what" split: which items are for me versus my developer.

### glossary.md
101. "Adapter: The small piece that lets KingsAuth talk to your database client". Rewrite: "A connector between KingsAuth and the database program your app uses."
102. "API key: A secret a script uses to call your server with limited powers". Rewrite: "A password for software rather than people, so programs can use your app with limited access."
103. "Bundler: A service that sends smart wallet operations to the network for you." Rewrite: "A delivery service that carries a smart wallet's requests to the blockchain."
104. "Callback address: ... a provider sends people back to after they sign in." Fine-ish, but "provider" unexplained.
105. "Entitlement: A short, signed statement from the wallet service saying which plan a project is on." Rewrite: "Proof from us that your app is on Free or Pro."
106. "Handler: The one function that receives every request under /api/auth." Rewrite: "The single entry point in your app that KingsAuth listens at."
107. "OAuth: A standard way to sign in with an account from another service." Acceptable but "standard" vague. Rewrite: "The method behind 'Sign in with Google'."
108. "Paymaster: A service that pays network fees on behalf of your users." OK, but add that it costs money to whoever funds it. Who pays? Not stated anywhere: is it me? Rewrite: "A service that pays blockchain fees for your members. You supply the money for the fees."
109. "Permission: One thing a person may do, written resource:action." Rewrite: "One thing a person is allowed to do, such as 'edit a post'."
110. "Policy: A function you write..." Rewrite: "Your own custom rules for who is allowed to do what."
111. "RPC address: The address of a node your server uses to read and send on a network." Rewrite: "The connection point to a blockchain network. A provider gives you one, often for a fee."
112. "SAML / SCIM" definitions use "standard" and "system". Rewrite: "SAML: one sign-in for all of a company's tools. SCIM: when someone joins or leaves the company, their account here is created or removed automatically."
113. "Session: The proof that a person signed in on one device." Rewrite: "Keeps a person signed in so they do not have to log in on every page."
114. "Session key: ..." Rewrite: "Lets your app send money from a wallet on someone's behalf, but only up to a limit they approved once."
115. "Smart wallet: A wallet that is also a small program on the network." Rewrite: "A wallet that can enforce rules, such as spending limits."
116. "Testnet: A practice network with coins that have no value." Good, but missing "mainnet" (the real one). Add.
117. "Trusted origin: An address you allow to send requests to your routes." Rewrite: "A website address you allow to use your sign-in."
118. "Unit: A part inside an organization, such as a group or a cell." Fine. Missing terms: blockchain, token, chain, contract, key (wallet), project key, audit, migration, hosted service, enterprise add-on, step-up is there, mainnet, passphrase, PRF, SSO, Postgres, framework, Espees.
119. "Intro line: Plain meanings for the words used in these docs." Yet many terms used in the docs are missing (see above), and the glossary itself uses undefined words (route, node, network).

### faq.md
120. "A library you add to your app's server." Rewrite: "Software your developer adds to your app so it can handle sign-in, accounts, teams and wallets."
121. "Any server that can pass a web request to a function will work." Rewrite: "If your developer is unsure, they can ask us."
122. "In your own Postgres database. KingsAuth never sends user data to us." Contradicts the hosted dashboard and wallet service somewhat (usage counts go to you). Rewrite: "Your members' details never leave your database. Only payment counts for wallets are sent to our wallet service."
123. "Always handle a user with no email. Show their name instead." Written to developers; no reassurance on what a member experiences. Rewrite: "Some KingsChat users share no email. Your app will still work, but you will not be able to email them."
124. "Because a provider might not have checked that the person owns that address." "Provider" again. Rewrite: "Because some sign-in services do not confirm an email really belongs to the person."
125. "Can wallets hold real money? Not yet." Needs a next step: "When will they?" Rewrite: "Not yet. They will after independent experts check the design. Use wallets only for practice now."
126. "What if a user loses their phone? They recover the wallet using the server's part and the backup." Rewrite: "They sign in on a new phone and use their backup. Your app must offer this screen."
127. FAQ lacks: Do I need a developer? Who supports me? Is there a company behind this, a contract or a service agreement? Is there phone or email support? What if the free service goes away? What happens to my data if I leave? Is it licensed freely (the landing says Licences)? Am I locked in?

### kingschat.md
128. "You give KingsAuth your client ID. It handles the redirect, the code exchange and the checks." Rewrite: "You give KingsAuth a number that identifies your app to KingsChat. KingsAuth then handles the rest of the sign-in."
129. "A project in the KingsChat developer portal. You need its client ID." Where is the portal and who approves? No link. Add one.
130. "Note its client ID, and its API key if you want names, pictures and emails." "API key" here differs from the dashboard API key. Rewrite: call it "KingsChat key" to avoid confusion with the project key.
131. "Register this redirect address: https://your-app.example/api/auth/callback/kingschat (your baseURL plus ...)". Rewrite: "Tell KingsChat the web address where people return after signing in. It is your website address followed by /api/auth/callback/kingschat."
132. "Or let init do it: npx kingsauth init --kingschat-client-id ID ..." Rewrite: say only "your developer can also do this in one command."
133. "The state value is single use, lasts 10 minutes and is tied to the browser with a cookie." Rewrite: "Each sign-in attempt works once, expires in 10 minutes, and only in the browser that started it."
134. "checked against KingsChat's published signing keys (RS256), its issuer, your client ID and its expiry. The person's id (sub)..." Dense. Rewrite: "We confirm the proof from KingsChat is genuine, was meant for your app, and has not expired. People are recognized by their KingsChat id, not by email."
135. "Access and refresh tokens are encrypted in your database and never sent to browsers." Rewrite: "The passes KingsChat gives your app are stored locked in your database and never given to the visitor's browser."
136. "An email is saved only when KingsChat says it is verified and no one else uses it ... that ends with account_exists". Rewrite: "If someone already has an account with that email, KingsChat sign-in will not merge it and the person is asked to sign in the usual way."
137. "If KingsChat refuses profile access (project_cannot_access_profile), sign-in still works, without a profile." Rewrite: "Sometimes KingsChat does not allow your app to see names or pictures. Sign-in still works, but your app will show less about the person."
138. "Using the person's KingsChat access token ... kingschat_reauth_required". Rewrite: "If you want your app to act in KingsChat on a person's behalf, they may need to sign in again after a while."
139. "The portal's 'Test Redirect URL' button posts to the callback with no cookies. KingsAuth answers 400 kingschat_redirect_test." A success that looks like an error. Rewrite: "When you use KingsChat's test button, you will see an error message. That is expected. It means the address is set up correctly."
140. "A mobile app that already has a KingsChat code posts {"code"} to ..." Rewrite: "Mobile apps have a separate route; your mobile developer will use it."
141. "Web sign-ins that fail after leaving your site return to errorCallbackURL?error=<code>." Rewrite: "If sign-in fails, the person returns to a page you choose, with a short error name your developer can read."
142. No statement on the KingsChat status "tested against a fake only". Landing says it "works out of the box", but the page never says it is untested with the real KingsChat. Rewrite: add "Tested against our own copy of KingsChat. Please try with your real test account before launch."

### saml.md
143. "This is called single sign-on, and the standard it uses is SAML 2.0. KingsAuth is the service provider: it asks, and believes only an answer signed by a certificate you listed." Rewrite: "This is called single sign-on. A company proves who its staff are with a digital stamp, and KingsAuth only accepts answers carrying a stamp you have approved."
144. Code with entityId, ssoUrl, certificates, domains. Rewrite: add a plain table for each term from the company.
145. "Company sign-in is part of the enterprise add-on. Packages explains how to install it." Price unknown. Rewrite: "The add-on is a separate package. [Price: ...]"
146. "npm install @kingsauth/enterprise". The package name is a placeholder per project notes; mismatch risk. Rewrite: confirm the real name or say "name to be confirmed."
147. "From the company: its identity provider's name (entity ID), its sign-in address and its signing certificate." Rewrite: "Ask the company's IT team for three things: their sign-in system's name, its web address, and a security certificate file."
148. "Give the company two addresses from your app: the metadata at ..., or the sign-in address at ... /acs." "Two addresses" but sentence says "or". Confusing. Rewrite: "Give the company's IT team either of these two addresses (they will say which they need)."
149. "Set domains to the email domains it speaks for. Add organization to put new people into one of your organizations." Rewrite: "List the company's email endings, such as acme.example, so people with those emails are sent to their company's sign-in."
150. "A response with a bad signature redirects to errorCallbackURL?error=saml_signature_invalid." Rewrite: "If the company's answer is not properly stamped, the person is sent back to your error page."
151. "checks the signature on the assertion itself ... the issuer, the audience and the time window, and that the assertion was not used before." Rewrite: "We check the stamp, who sent it, that it was meant for you, that it is recent, and that it has not been used before."
152. "People are matched by the company's own name for them, never by email alone." Rewrite: "People are recognized by their company account id, not just their email."
153. Page never says that it has not been tried with a real company system (project notes say tests use own signed responses). Rewrite: "Tested with simulated responses. Please try with the company's real test setup before relying on it."

### security-watch.md
154. "Security watch looks for three attacks ... a sign-in from too far away too soon, and a session cookie used in a different browser." Rewrite: "It catches three problems: someone trying many passwords from one place, a sign-in from far away right after another elsewhere, and a stolen login being used on a different device."
155. "In the config it is called sentinel." Two names for one thing. Rewrite: pick one; say "your developer will see the word sentinel in settings."
156. "For the travel check, your proxy or CDN must set headers with the caller's position." Rewrite: "For the travel check, your hosting setup must pass along the visitor's rough location. Ask your developer or host."
157. `geo: { latitudeHeader: "x-vercel-ip-latitude", ...}` assumes a specific host (Vercel) without saying so.
158. "Choose an action for each signal: "block", "step_up" or "off"." "Signal" and "step_up" unexplained. Rewrite: "For each problem choose: block the sign-in, ask the person to confirm again, or ignore it."
159. "Blocked sign-ins answer 403 sentinel_blocked." Rewrite: "A blocked person sees whatever message your developer writes."
160. "Ask your screens to react. GET /api/auth/session shows session.risk" Rewrite: "Your developer can read whether a session is flagged and show a warning."
161. "Fail a sign-in against many accounts from one address... audit event sentinel.credential_stuffing". "Credential stuffing" is unexplained. Rewrite: "attackers try leaked passwords from other sites on many accounts."
162. "Addresses and accounts are stored as keyed hashes, and records expire with the window." Rewrite: "We keep scrambled records only for as long as needed."
163. "Set the position headers only from your own proxy, and make sure it overwrites them." Rewrite: "Make sure only your own hosting layer sets the visitor's location, so a visitor cannot fake it."
164. "A store that fails never locks people out. KingsAuth lets the sign-in through and logs a warning." This means protection silently turns off during a failure. Rewrite: "If the protection's storage fails, people can still sign in, but they are not protected until it is fixed. A warning is written to your logs."
165. The landing page "Security watch" picture promises "see ... as they happen", but this page has no screen; you only get an audit trail via developers. Rewrite: "KingsAuth does not include a screen for this. Your developer builds one or forwards events to a tool."

## Cross-cutting issues
166. No page tells a non-technical founder what the total effort or the ongoing cost is (developer hours, database hosting, email-sending service, add-on, wallet node address).
167. Support, company behind it, contract and long-term promises are absent.
168. Free vs paid is not stated for the enterprise add-on, mailers, or database; only wallet transactions have a price.
169. Pages mix developer steps ("Steps") with decisions ("What should I choose?"), so a founder cannot find "what I decide" versus "what my developer does".
170. "Project" is used for three different things: a hosted project, a KingsChat portal project, and the developer's code project.
171. "Key" is used for wallet key, API key, project key, session key, passkey, signing key and secret, often with no distinction.
