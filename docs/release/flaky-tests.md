# Flaky tests: what we found and what we fixed

A test that sometimes fails for no reason teaches people to ignore red builds. Before the first release we made the package tests trustworthy. This page records what was failing, why, and what we changed. It also says how CI now guards against it.

## The symptom

Now and then a whole test file in `packages/kingsauth` failed with this message, on `main` too:

```text
Unable to deserialize cloned data due to invalid or unsupported version.
```

Run alone, the same file passed. The failure moved from file to file: `wallet-anvil`, `oauth` and others.

## How we reproduced it

We ran the whole package suite in a loop. Two of the first two runs failed. We then cut the suite down by halves until two files were enough: `wallet-anvil.test.ts` and `twofactor.test.ts` together failed in 4 of 6 runs.

The same pair run with `KINGSAUTH_QUIET=1`, which turns off the "✓ kingsauth ready" line, failed in 0 of 6 runs. That pointed at the text KingsAuth prints.

## The cause

The Node test runner starts each test file in its own process. That process reports to the runner through its standard output, as binary messages that each begin with the two bytes `FF 0F`, then a size, then the data.

Anything else written to that same output lands between the messages. This includes the "✓ kingsauth ready" line and every `console.log` in a test or in a library under test. The runner finds messages by searching for the two header bytes in what the operating system hands it. Under load the operating system sometimes splits or joins those chunks differently, the runner starts reading in the wrong place, and it reports the error above for the whole file.

What we saw that fits this:

- The failures always came right after a plain text line, at the same test.
- The test process had finished fine. The runner sent it a stop signal after the parse error.
- A copy of the process output showed the binary messages intact, with plain 20 byte text lines between them.
- It needs load, because only then is the chunking unlucky.

We did not turn test isolation off. Isolation was not the cause. We also did not add retries.

## The fix

`test/helpers/keep-stdout-clean.mjs` is loaded with `node --import` in the `test` script of both packages. Inside a test process it wraps `process.stdout.write`. A chunk that is a runner message passes through. Anything else goes to standard error instead. Nothing is hidden: the lines still reach the log. KingsAuth itself prints exactly what it printed before.

We could not check the Node issue tracker from the machine that did this work, so this page does not link a Node issue. If you open one, add its link here.

Other workspaces (`services/wallet`, the dashboard, the docs site, the Next.js app, the live test network suite) still run plain `node --test`. None of them has shown the failure. If one does, add the same `--import`.

## Other flaky tests the loop found

| Test | What went wrong | Fix |
| --- | --- | --- |
| `next-startup` and `nuxt-startup` | Fixed ports (5177 to 5179, 5188, 5189). A `next dev` left over from a stopped run kept its port, and the next run failed with `EADDRINUSE`. | `test/helpers/ports.ts` asks the operating system for a free port. |
| `wallet-anvil` | Fixed Anvil ports (18601, 18602). A left over Anvil kept answering with old balances, and a second one could not bind its port and said nothing. | The test takes free ports in `before`. |
| `wallet-anvil`, "minimal config" | It read the balance of the receiving address right after `send`. `send` returns when the network accepts the transaction, as on any chain, and Anvil puts it in a block a moment later. The read sometimes came first and saw 0. We checked the failure: the transaction was in block 1, successful, for the right amount, only later than the read. | The test waits for the receipt, then reads the balance. The code under test was right. |
| `startup`, "two servers starting at once" | The test dropped its database with `WITH (FORCE)` while a closed connection was still leaving. The server cut it, and the client reported "terminating connection due to administrator command" as an error in whichever test was running. We saw it once in the full suite and never alone, so this is the likely cause rather than a proven one. | The test waits until the server shows no session on that database, then drops it without force. |

One more cause is worth knowing: two test runs on one machine at once kill each other's Anvil and report that the chain cannot be reached. Run one suite at a time.

## The results

Before the fixes, the full suite failed in 2 of the first 2 runs (the file-wide message). With the stdout fix alone, 2 of the next 7 runs still failed: one on the balance read, one on the database drop.

After all the fixes, the full package suite ran 20 times in a row on one machine, with Postgres and Anvil in place: 20 runs, 198 tests each, 0 failures.

## How CI guards this now

The job "Packages (suite three times in a row, to catch flaky tests)" in `.github/workflows/ci.yml` runs on every pull request that changes something under `packages/`. It runs the whole package suite three times in a row, with Postgres and Anvil in place, and fails on the first red run. A test that fails one time in three now shows up before it is merged.

If it fails, read the log of the failing run first. A test that is red only on the repeat run is a flaky test: fix its cause, as above. Do not rerun the job until it goes green.

## When you write a test

- Do not print plain text from a test or a helper it starts, unless the run goes through the `--import` above.
- Never hard code a port. Use `freePort()` from `test/helpers/ports.ts`.
- After a transaction, wait for its receipt before you read state.
- Stop every process a test starts in `after`.
