# Give users wallets

Give every user a wallet for Espees and other tokens, with no seed phrase to lose. Each wallet's key is split into three parts, and any two can approve a payment.

Two things turn wallets on: a wallet key, and one RPC address for each network you choose. After that, one call in your app gives a person their wallet.

```ts
// auth.ts
wallets: {
  walletKey: process.env.KINGSAUTH_WALLET_KEY,
  chains: {
    "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
  },
},
```

```ts
// in your app, on the person's device
const wallet = await client.wallet.ensure("base-sepolia");
await wallet.send({ to: "0x...", value: "0.01" });
```

Wallets run on test networks only for now. The key-splitting library has not been audited yet, and main networks come after that audit. Wallets that facilitate Espees transactions use the same design once the Espees network's test network is available. For the idea in plain words, read [Wallets explained](wallets-explained.md). To go from nothing to a first send, follow the [wallets quickstart](wallets-quickstart.md).

## Already using KingsAuth? Add wallets

```sh
npx kingsauth add wallets --chains base-sepolia
```

```txt
  Changes to lib/auth.ts:

  +    wallets: {
  +      walletKey: process.env.KINGSAUTH_WALLET_KEY,
  +      chains: {
  +        "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
  +      },
  +    },

  Apply this change? (y/n) y
  ✓ Updated lib/auth.ts

  Add to your environment:

  KINGSAUTH_WALLET_KEY=<a new random value>
  BASE_SEPOLIA_RPC_URL=
```

The command edits your auth file with a code parser, so your formatting and comments stay. It adds only what is missing, makes sure the start-up file exists, refuses main networks, and never touches an env file. What an RPC address is, where to get one, keeping the wallet key safe and adding `migrate` to your deploy step are explained in the [wallets quickstart](wallets-quickstart.md#already-using-kingsauth-add-wallets). Every flag is in [the command line page](cli.md#add).

## What you'll build

A wallets block in your auth file, and a screen that creates the wallet, shows its balance and sends a payment.

## Before you start

- A working app with sign-in ([Quickstart](setup.md)).
- An RPC address for each network you choose. Read [What an RPC address is](wallet-networks.md#what-an-rpc-address-is) first.

## Steps

1. Add the wallets settings. In an app that already uses KingsAuth: `npx kingsauth add wallets --chains base-sepolia` (see [Already using KingsAuth? Add wallets](#already-using-kingsauth-add-wallets)). In a new app: `npx kingsauth init --wallet-chains base-sepolia`.

2. Put the two values the command printed in your environment: the new `KINGSAUTH_WALLET_KEY`, and in `BASE_SEPOLIA_RPC_URL` the address your node provider gave you for that network.

3. Start your app. In development it creates its own tables. When it starts it checks the wallet settings, including that each RPC address serves the network you named, and prints `✓ kingsauth ready` or what to change ([Start-up checks](start-up-checks.md)). In production, run `npx kingsauth migrate` in your deploy step ([Going live](going-live.md)).

4. Use it from your screens. `createClient()` needs no arguments on the same origin:

   ```ts
   import { createClient } from "kingsauth/client";

   const client = createClient({
     backup: {
       passphrase: () => prompt("Choose a backup passphrase (12 characters or more)") ?? "",
       saveFile: (file) => download("wallet-backup.json", JSON.stringify(file)),
     },
   });
   const wallet = await client.wallet.ensure("base-sepolia");
   console.log(wallet.address);
   ```

5. Read the balance and send.

   ```ts
   await wallet.balance();
   const { explorerUrl } = await wallet.send({ to: "0x...", value: "0.01" });
   ```

## Test it

Create a wallet, then send a little test coin to its address from a faucet (a site that gives free test coins). Read the balance, then send some on.

## Behind the scenes

Your server builds each transaction and the person's device checks it before signing. The signed transaction must match the wallet's own address before it is sent. Every create, send and recovery goes in the audit log. The browser gets `wallet.wasm`, the file that runs the device's part of the key, from your own server at `/api/auth/wallet.wasm`, so there is nothing to copy.

## Next steps

- [Wallet networks](wallet-networks.md): the six test networks, RPC addresses and faucets.
- [Send Espees and tokens](send-espees-and-tokens.md): tokens and contracts.
- [Smart wallets](smart-wallets.md): wallets that follow rules.
- [Recovering a lost device](recover-a-lost-device.md): get a wallet back.

## Reference

The sections below are the full reference. Read them when you need an exact option.

## How the key is split

Every wallet key is made in three pieces, and any two of them can sign. The whole key is never put together, not even while signing.

| Piece | Who holds it | Kept how |
| --- | --- | --- |
| Device | The person's browser or app, through `kingsauth/client` | In the browser, IndexedDB, sealed with a key the browser will not let scripts read out |
| App | Your server, through KingsAuth | In your database, sealed with `KINGSAUTH_WALLET_KEY` |
| Backup | The person | Sealed with their passkey (the passkey's PRF output), or in a file sealed with a passphrase |

Sending uses the device and app pieces. If the device is lost, the app and backup pieces make a fresh set of three, and the wallet keeps its address. The old device piece and the old backup stop working at that moment.

Your server cannot sign alone: it holds one piece. Nor can a stolen phone: it holds one piece and needs your server to agree.

One moment needs care: while a wallet is being made or recovered, the person's device holds its own piece and the backup piece together, until the backup is sealed a moment later. Both belong to the person, and neither reaches your server unsealed.

## The settings

Two settings are required. There is no default network and no built-in RPC address: you choose each network and give its address.

```ts
wallets: {
  walletKey: process.env.KINGSAUTH_WALLET_KEY,
  chains: {
    "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
  },
},
```

| Setting | What it is |
| --- | --- |
| `walletKey` | Seals your server's piece of every wallet key. Write it in your auth file from `KINGSAUTH_WALLET_KEY`. At least 32 characters, and not the same value as `secret`. Losing it means losing every app piece, so back it up the way you back up your database. |
| `chains` | An object keyed by chain, chosen by you. Each entry needs `rpcUrl`: the address of a node for that network. |

KingsAuth does not start when:

- `walletKey` is missing, shorter than 32 characters, or the same as `secret`.
- `chains` is empty.
- A chain key is not one of the supported keys. The message lists them. A main network key is refused: wallets run on test networks only until the audit.
- A chain has no `rpcUrl`, or it is not `https` (`http` is allowed only for `localhost`).
- An `rpcUrl` does not answer, or answers with another network's chain id. The message names the chain and the setting to fix. Provider addresses often carry a key, so the message shows the host only.

These checks run when your app starts, with the rest of the checks `npx kingsauth doctor` makes. An error stops start-up. A warning prints once. Await `auth.ready()` when you want a server to stop at boot instead of on its first request. Keep `npx kingsauth doctor` in CI.

### Chains

| Key | Network | Native unit | Smart accounts |
| --- | --- | --- | --- |
| `ethereum-sepolia` | Ethereum Sepolia | ETH | yes |
| `base-sepolia` | Base Sepolia | ETH | yes |
| `arbitrum-sepolia` | Arbitrum Sepolia | ETH | yes |
| `optimism-sepolia` | OP Sepolia | ETH | not yet |
| `polygon-amoy` | Polygon Amoy | POL | yes |
| `bnb-testnet` | BNB Chain Testnet | tBNB | yes |

Amounts are always written in native units as text, such as `"0.01"`, never as floating-point numbers.

## Options

Everything below is optional. Turn on only what you use.

### Limits

```ts
wallets: {
  perTransactionLimit: "0.1",  // more than this needs a fresh step-up (default "0.1")
  dailyLimit: "1",             // the most one wallet sends in any 24 hours (default "1")
  confirmNewRecipients: true,  // a fresh step-up before the first send to an address (default true)
},
```

### Tokens and contracts

A wallet sends only what you list. Add ERC-20 tokens by symbol, and contracts by name with the functions that may be called:

```js
chains: {
  "base-sepolia": {
    rpcUrl: process.env.BASE_SEPOLIA_RPC_URL,
    tokens: {
      USDC: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", decimals: 6, dailyLimit: "100", perTransactionLimit: "20" },
    },
    contracts: {
      badges: { address: "0x...", functions: ["mint(address,uint256)"], confirm: true },
    },
  },
},
```

| Field | What it does |
| --- | --- |
| `tokens.<symbol>.address`, `decimals` | The token contract on this chain and its decimals (6 for USDC, 18 for most). |
| `tokens.<symbol>.dailyLimit` | Required. The most one wallet sends of this token in any 24 hours, in token units. |
| `tokens.<symbol>.perTransactionLimit` | Sending more needs a fresh step-up. Default: a tenth of the daily limit. |
| `contracts.<name>.address` | The contract on this chain. |
| `contracts.<name>.functions` | Signatures that may be called, written exactly like `mint(address,uint256)`: no spaces or argument names. Arguments may be `address`, `bool`, `uintN`, `intN`, `bytesN`, `bytes` and `string`. |
| `contracts.<name>.confirm` | A fresh step-up before every call. Default `true`. |

Anything else is refused: another token (`token_not_allowed`), another contract (`contract_not_allowed`) or another function (`function_not_allowed`). Native coin sent along with a call counts against the native limits.

### Smart accounts

On a chain with `account: "safe"`, each new wallet gets a smart account: a [Safe](https://safe.global) that the split key owns. The Safe holds the funds and sends through your ERC-4337 bundler.

```js
chains: {
  "base-sepolia": {
    rpcUrl: process.env.BASE_SEPOLIA_RPC_URL,
    account: "safe",
    bundlerUrl: process.env.BASE_SEPOLIA_BUNDLER_URL,  // your bundler, EntryPoint v0.7
  },
},
```

- **Only audited contracts that are already deployed.** The Safe is a Safe v1.4.1 (`SafeL2`) with the Safe4337Module v0.3.0, made by Safe's own proxy factory and run through the EntryPoint v0.7, all at the addresses Safe publishes. KingsAuth deploys no contract of its own and owns none. Before the first Safe on a chain is deployed, your server checks that each of these contracts is there and, where Safe publishes a code hash, that the code is exactly the published code. If not, the send is refused (`account_unavailable`).
- **The address is known at once.** The Safe's address follows from the key alone, so `wallet.address` is the Safe's address from the moment the wallet is made, before anything is on chain. `wallet.owner` is the key's own address. Fund the Safe's address.
- **Deployed on the first send.** The first send carries the call that deploys the Safe, in the same operation, and its fee covers both. Nothing is deployed for a wallet that never sends.
- **The same checks.** Limits, step-up, allow-lists, the client's check and the audit log work as for any wallet. The client checks that the operation comes from this key's own Safe, makes exactly the call asked for and nothing else, deploys only this Safe, and stays within sane gas limits and a short validity window (at most an hour; your server asks for 15 minutes). The split key signs the module's hash of every field of the operation, so a bundler cannot change any of it.
- **Calls to the Safe itself are refused**, as are sends to the key's own address, so no app call can change the Safe's owners or modules.
- **Your bundler.** KingsAuth talks to `bundlerUrl` over JSON-RPC through your server's `fetch`, like your RPC: no request leaves your server any other way. Before the first send on a chain it checks that the bundler serves that chain (`eth_chainId`) and the EntryPoint v0.7 (`eth_supportedEntryPoints`); then it calls `eth_estimateUserOperationGas` and `eth_sendUserOperation`. A send answers with `userOpHash`. When you list transactions, KingsAuth asks `eth_getUserOperationReceipt` about up to five sends that have no transaction hash yet, records the hash, and marks a send `failed` if its operation reverted on chain. Any ERC-4337 bundler for EntryPoint v0.7 works; keep its API key in the URL or in your `fetch`, on the server only.

The `account` setting applies to wallets made from then on. A wallet made as `"eoa"` stays one.

### Pro features

Three features for smart accounts are part of the Pro plan. Ask for them with `plan: "pro"` in `wallets`, together with your project key and the wallet service's address:

```js
wallets: {
  plan: "pro",
  projectKey: process.env.KINGSAUTH_PROJECT_KEY,      // kwp_..., from the wallet service
  entitlementUrl: process.env.KINGSAUTH_WALLET_SERVICE,
  chains: {
    "base-sepolia": {
      rpcUrl, account: "safe", bundlerUrl,
      paymaster: { url: process.env.PAYMASTER_URL, context: { sponsorshipPolicyId: "..." } },
    },
    "ethereum-sepolia": {
      rpcUrl, account: "safe", bundlerUrl,
      tokens: { USDC: { address: "0x...", decimals: 6, dailyLimit: "100" } },
      paymaster: { url: process.env.PAYMASTER_URL, feeToken: "USDC", maxFee: "2" },
      sessionKeys: { enabled: true, maxSeconds: 604800, gasFloat: "0.002" },
    },
  },
},
```

**The plan is checked, not trusted.** `plan: "pro"` only says what you want. The features work while the wallet service has given your project a current Pro entitlement: a short statement, signed by the service, that names your project, its plan and the features. KingsAuth checks the signature against a key built into `wallet.wasm`, asks the service for a fresh one about once an hour, and keeps the latest in your database (`wallet_entitlement`), so every server process sees it. If the service cannot be reached, the last entitlement keeps working until it expires and for one more day. Then, or when payment lapses and the service issues a free entitlement, the features switch off cleanly:

- sends carry on, with ordinary fees paid from the account (a paymaster or fee token is skipped, not failed);
- new session keys are refused (`plan_required`), and live ones are revoked and queued for removal from the account;
- `GET /wallets` says what is going on: `plan: { configured, active, expiresAt, features }`.

Plain wallet sends never depend on the plan, with one exception: a project on the free plan that has used its 1,000 wallet transactions for the month gets `quota_reached` on new sends until the next month or an upgrade. Counting and plans are in [wallet-service/README.md](wallet-service/README.md); `GET /wallets` shows `plan.blocked` and `plan.reason` when this applies. The key that signs entitlements is the wallet service's; builds of KingsAuth that ship pin it, and a build made without it trusts only a development key (`plan.developmentKey: true`), which is for tests.

**Your paymaster pays the fees.** With `paymaster`, KingsAuth asks your own ERC-7677 paymaster service for its data (`pm_getPaymasterStubData`, then `pm_getPaymasterData` once gas is known) through your server's `fetch`, and puts it in the operation. `context` goes to the paymaster as it is, for example a sponsorship policy. The person needs no native coin for fees; anything they send still needs to be in the account. `confirm` shows `sponsored: true` and a fee of `"0"`. KingsAuth runs no paymaster: bring your own.

**Fees paid in a token.** Add `feeToken` (a symbol from the chain's `tokens`) and `maxFee` (in that token's units). The token's address goes to your paymaster as `context.token`. Each operation first approves the paymaster for exactly `maxFee` of the token, then makes the send, in one batch. The client checks the approval is exactly what the person is shown (`maxFee: "2 USDC"`, `feeToken: "USDC"`) and to the paymaster the operation names; anything else, and it signs nothing.

**Session keys.** A session key lets your app send from the person's account without their device, within limits they approve once: one asset (the native coin or a listed token), at most `limit` (renewed every `resetMinutes`, or once for the session's life when 0), until it expires.

```js
const { session } = await client.wallet.session.create({
  chain: "ethereum-sepolia", limit: "0.05", seconds: 3600,       // token: "USDC" for a token
  confirm: async (s) => window.confirm(`Let this app send up to ${s.limit} until ${new Date(s.expiresAt)}?`),
});
await client.wallet.session.send({ sessionId: session.id, to: "0x...", value: "0.01" });  // no device
await client.wallet.session.revoke({ sessionId: session.id });
await client.wallet.session.list({ chain: "ethereum-sepolia" });
```

- **The limit is on chain.** The session key is a delegate of the person's Safe in Safe's AllowanceModule v0.1.0, audited and deployed by Safe, with an allowance for one asset. The module refuses anything above the allowance, whoever asks, so not even your server can send more with the key. Setting it up is one operation the device signs (with a fresh step-up): it turns the module on the first time, adds the delegate, sets the allowance and sends the key a little native coin (`gasFloat`) for its own gas.
- **The key never leaves your server.** It is made there, sealed with `KINGSAUTH_WALLET_KEY` and opened only to sign a send. When the session expires or is revoked, the sealed key is deleted, so nobody can sign with it again. Rotating the wallet key reseals live session keys too.
- **Your other limits still apply.** Session sends count against the daily limits; they skip the step-up, which the person gave when they set the session up. Session keys send the native coin or a listed token, not contract calls.
- **Where.** Safe publishes the AllowanceModule on Ethereum Sepolia among the supported testnets, so session keys work there; KingsAuth refuses to start with `sessionKeys` on any other chain. When Safe deploys it on more chains, they join the list.
- **Small by default.** Leave `limit` out and the key gets the asset's `perTransactionLimit`, the most one send may be without a step-up. A larger limit is the person's explicit choice, up to the daily limit.
- **When the gas runs out**, a session send answers `session_out_of_gas`: start a new session key.
- **Ending a key takes it off the account too.** Deleting the sealed key stops your server using it, but the AllowanceModule has no expiry of its own, so the delegate and its allowance would stay on the person's account. When a session expires or is revoked, KingsAuth queues its removal (`removal: "queued"` in the session list). The next operation the person's device signs, such as their next send, also calls `removeDelegate` on the module for each queued key (at most 5), and the device checks those calls are exactly that and nothing else. To do it at once: `client.wallet.session.removeOnChain({ chain })`, or with `sessionId` for one session (an active one is revoked first). Removing can only take power away, and it costs the person one operation's fee, or none with a paymaster. Until it is signed, a copy of the key made before it was deleted could still spend what is left of the allowance, so keep allowances small and `resetMinutes` at 0 unless you need more.

### Contracts and upgrades

KingsAuth deploys no contracts and owns none. Every contract a wallet uses was written, audited and deployed by others, and KingsAuth holds their addresses fixed in its code:

| Contract | Version | What it does |
| --- | --- | --- |
| Safe (`SafeL2`) and its proxy factory | 1.4.1 | The smart account itself. |
| Safe4337Module and SafeModuleSetup | 0.3.0 | Lets the account run user operations; turns the module on when the account is made. |
| MultiSendCallOnly | 1.4.1 | Runs a batch of plain calls (a token fee approval with a send, a session key's setup). |
| EntryPoint | 0.7 | Runs user operations for every bundler. |
| AllowanceModule | 0.1.0 | Holds session key limits (Pro). |

Each Safe belongs to the person's split key alone. KingsAuth has no key, role or module of its own in it, and no way to change it.

**No upgrade happens by itself.** A Safe points at a fixed singleton and has only the modules its owner turned on. KingsAuth will never change either without the person: a newer version would be offered as an operation their own device checks and signs, and they may always decline and keep their account as it is. Apps cannot do it behind their back either: sends to the account itself are refused, and none of the contracts above may be listed in `contracts` (KingsAuth refuses to start if one is).

**If KingsAuth ever owns a contract**, it will be governed by a KingsAuth multisig (several keys held by different people) behind a timelock of at least seven days, and it will be listed here before anyone is asked to use it. Every change would wait in the timelock in public, so anyone can see it coming and move their funds or decline it before it takes effect. People will be able to opt out of upgrades: an upgrade would only reach an account whose owner signs it.

## Use it from your screens

`kingsauth/client` works in the browser and in Node. It calls your KingsAuth routes with the person's session cookie and runs the device and backup pieces itself.

```ts
import { createClient } from "kingsauth/client";

// In a browser, on the same origin as your server, no arguments are needed
// except how to keep a backup when the device has no passkey.
const client = createClient({
  backup: {
    passphrase: ({ purpose }) => askPerson(purpose),      // 12 characters or more
    saveFile: (file) => offerDownload(file),              // JSON; KingsAuth keeps no copy
    loadFile: () => askForTheFile(),                      // used by recovery
  },
});

// The person's wallet on a chain, made on the first call. Name the chain,
// unless your app has exactly one turned on. The result is aimed at that chain.
const wallet = await client.wallet.ensure("base-sepolia");

// Send. confirm lets the person see the most the network fee can be.
const { hash, explorerUrl } = await wallet.send({
  to: "0x...", value: "0.01",
  confirm: async ({ value, maxFee }) => window.confirm(`Send ${value}? Fee at most ${maxFee}.`),
});

// A token from your list, in token units, and a call to a listed contract.
await wallet.sendToken({ token: "USDC", to: "0x...", amount: "12.5" });
await wallet.call({ contract: "badges", function: "mint(address,uint256)", args: [wallet.address, "1"] });
await wallet.balance();                                   // { native, tokens: { USDC } }

// A new or replacement device. Needs a fresh step-up.
if (!(await wallet.hasDeviceShare())) await wallet.recover();

await client.wallet.list();                               // wallets, chains, limits
await client.wallet.transactions({ chain: "base-sepolia" });
```

`ensure`, `create`, `send`, `sendToken`, `call`, `balance` and `recover` take `chain`. It may be left out only when your server has exactly one chain turned on. With more, leaving it out stops with `chain_required`: KingsAuth never picks one for you.

Errors are `KingsAuthError` with a stable `code`, listed in [errors.md](errors.md#wallet-errors).

### Backups

The backup is never skipped. When you do not choose one per call, the client uses a passkey (WebAuthn PRF) if this device has one that supports it, and otherwise a passphrase file through the `backup` callbacks you gave `createClient`. If neither is possible, `ensure` and `create` stop with `backup_unavailable` and no wallet is made. The file is handed to `saveFile` before the wallet is final, so a failure there stops everything. Recovery uses the same defaults: it reads the wallet's backup kind from your server, then asks for the file and passphrase through `loadFile` and `passphrase`, or for the passkey.

To choose per call, pass `backup: { kind: "prf" }` or `backup: { kind: "file", passphrase }` to `create`, and `backup` and `newBackup` to `recover`.

- **Passkey (`prf`).** The client asks a passkey for its PRF output (a secret only that passkey can produce) and seals the backup piece with it. The sealed backup is stored on your server so any signed-in device can fetch it, but your server cannot open it. Most current platform passkeys support PRF. If one does not, the client throws and you can offer a file instead. In Node, pass the PRF output yourself as `secret`.
- **File (`file`).** The backup piece is sealed with the passphrase (PBKDF2-SHA256 with 600,000 rounds, then AES-GCM) into a JSON file of about 160 KB. Nothing is stored on your server. Ask the person to keep the file and the passphrase in different places.

The client never sends the passphrase, the PRF output or an unsealed backup piece to your server.

### While a wallet is made

For the few seconds a wallet is made or recovered, the device runs both its own piece and the backup piece. KingsAuth keeps that moment short: the passkey is asked, or the passphrase turned into a key, before it starts, and the backup piece is sealed and wiped the moment it exists. So with a passkey backup the person sees the passkey prompt first, then the wallet is made.

### The device piece

In a browser the device piece is kept in IndexedDB, sealed with an AES key the browser marks as not readable by scripts. Clearing site data removes it; the person then recovers with their backup. Pass `storage` to `createClient` to keep it elsewhere, for example in a native app's secure storage. `memoryStorage()` keeps it in memory only, for tests.

## Checks on every send

Your server builds the transaction: it asks the chain for the nonce, fees and gas, and checks that the balance covers the amount and the most the fee can be. Then:

- **The client checks it.** Before signing, the client builds the call again from what the person asked for (for a token, `transfer(to, amount)` on the token's address; for a contract, the function and its arguments) and checks that the transaction makes exactly that call, on that chain, and that the signing hash is the transaction's own. If anything differs it signs nothing (`transaction_mismatch`). `confirm` receives what will happen: the kind, the recipient or contract, the amount or token amount, the function and its arguments, and the most the fee can be.
- **Limits.** Sending more than `perTransactionLimit` (or a token's own), to an address this wallet has never sent to, or calling a contract with `confirm` on, needs a fresh [step-up](routes.md#step-up). The answer is `403 step_up_required` with `reasons`: `above_limit`, `new_recipient`, `contract_call`. Each token has its own daily limit; the native coin's covers native sends and the value of calls. Sending more than `dailyLimit` in any 24 hours is refused (`daily_limit_reached`, with `remaining`). Sends being signed count straight away; sends that failed do not.
- **The signature is checked before broadcast.** The signed transaction must recover to the wallet's own address (`tx.Sender()`), or nothing is sent.
- **Broadcast through your RPC.** KingsAuth calls `eth_sendRawTransaction` on your `rpcUrl` and records the hash.
- **For a smart account**, the signature must recover to the Safe's owner before the operation goes to your bundler, and each gas limit is capped (5,000,000) so an estimate cannot run up the fee.

Every create, send and recovery is in the audit log (`wallet.created`, `wallet.sent`, `wallet.recovered`).

## Where it runs

Wallets live in a separate file, `wallet.wasm`, which loads only when `wallets` is set. The main engine stays as small as before.

| File | Size | Compressed (gzip) |
| --- | --- | --- |
| `engine.wasm` | 5.3 MB | 1.4 MB |
| `wallet.wasm` | 8.2 MB | 2.5 MB |

Your handler serves `wallet.wasm` at `/api/auth/wallet.wasm` (with a long cache, and a version in the address so an upgrade is never stale). The browser downloads it once, when it first creates, sends or recovers. Making a wallet takes about two to three seconds, most of it on the person's device; a send takes well under a second plus the RPC's time.

A wallet step (create, send or recover) is a short conversation between the client and your server, for up to three minutes. Each step is kept in your database (the `wallet_run` table, sealed with `KINGSAUTH_WALLET_KEY`), so any server process or serverless function can continue it: no sticky sessions are needed. A process that picks up a step it did not start rebuilds it from the database first, which adds a little time to that request. Each step is answered once: if two servers answer the same step at the same moment, one answer is kept and the other is thrown away before it is sent.

## Changing the wallet key

`KINGSAUTH_WALLET_KEY` seals your server's piece of every wallet. To change it (for example after it may have been seen by someone it should not have been) without losing any wallet:

1. Make a new key with `npx kingsauth secret`.
2. On every server, set `KINGSAUTH_WALLET_KEY_PREVIOUS` to the old key and `KINGSAUTH_WALLET_KEY` to the new one, and deploy. Everything keeps working: pieces sealed with the old key still open, and each is sealed again with the new key the next time it is used.
3. Run `npx kingsauth rotate-wallet-key` once. It seals every remaining piece with the new key and says how many it changed. It is safe to run again, and alongside live traffic.
4. When it reports that every wallet is on the new key, remove `KINGSAUTH_WALLET_KEY_PREVIOUS` and deploy again.

If it reports pieces that open with neither key, keep the old key until you have looked at them: their wallet ids are in your server's log. Several old keys can be given, separated by commas, or as `walletKeyPrevious: [...]` in your auth file.

## Deleting

Deleting an account (including the [inactive-account clean-up](config.md#keeping-user-data)) deletes its wallets and their history. The funds stay on the chain, but nobody can sign for them afterwards. Ask people to move what they hold first; on testnets this matters little.
