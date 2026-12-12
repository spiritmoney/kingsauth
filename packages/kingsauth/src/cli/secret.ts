// `kingsauth secret`: makes a new app secret (32 random bytes).
import { newSecret, setEnv, type Ctx } from "./util.ts";

export async function secretCommand(ctx: Ctx, opts: { write?: boolean }) {
  const secret = newSecret();
  if (!opts.write) {
    ctx.out(secret);
    return 0;
  }
  if (setEnv(ctx.cwd, "KINGSAUTH_SECRET", secret)) {
    ctx.out("Added KINGSAUTH_SECRET to your env file.");
  } else {
    ctx.out("KINGSAUTH_SECRET is already set; left it unchanged. Changing it signs everyone out.");
  }
  return 0;
}
