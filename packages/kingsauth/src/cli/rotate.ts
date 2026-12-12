// `kingsauth rotate-wallet-key`: seals every wallet's app piece with the
// current KINGSAUTH_WALLET_KEY. Rotating:
//   1. Make a new key with `npx kingsauth secret`.
//   2. Set KINGSAUTH_WALLET_KEY_PREVIOUS to the old key and
//      KINGSAUTH_WALLET_KEY to the new one, on every server, and deploy.
//      Pieces are sealed again as they are used.
//   3. Run this command to do the rest at once.
//   4. Remove KINGSAUTH_WALLET_KEY_PREVIOUS and deploy again.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { authCandidates } from "./doctor.ts";
import { loadEnv, UsageError, type Ctx } from "./util.ts";

export async function rotateCommand(ctx: Ctx, opts: { config?: string; json?: boolean }): Promise<number> {
  const file = opts.config ?? authCandidates.find((f) => existsSync(join(ctx.cwd, f)));
  if (!file) throw new UsageError("No auth file found. Pass --config <file>.");
  for (const [k, v] of Object.entries(loadEnv(ctx.cwd))) process.env[k] ??= v;
  const mod = await import(pathToFileURL(join(ctx.cwd, file)).href);
  const auth = mod.auth ?? mod.default;
  if (typeof auth?.rotateWalletKey !== "function") throw new Error(`${file} does not export \`auth\`.`);
  if (!process.env.KINGSAUTH_WALLET_KEY_PREVIOUS) {
    ctx.err("KINGSAUTH_WALLET_KEY_PREVIOUS is not set. Pieces sealed with an old key will be counted as failed.");
  }
  const rep = await auth.rotateWalletKey();
  if (opts.json) {
    ctx.out(JSON.stringify(rep));
  } else {
    ctx.out(`Wallets: ${rep.wallets}. Session keys: ${rep.sessions ?? 0}. Sealed again with the new key: ${rep.resealed}. Already on the new key: ${rep.current}. Could not open: ${rep.failed}.`);
    if (rep.failed) {
      ctx.out("Some pieces open with neither key. Their wallet ids are in the log. Keep KINGSAUTH_WALLET_KEY_PREVIOUS until they are dealt with.");
    } else {
      ctx.out("Every wallet is on the new key. You can now remove KINGSAUTH_WALLET_KEY_PREVIOUS and deploy.");
    }
  }
  return rep.failed ? 1 : 0;
}
