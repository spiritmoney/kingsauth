// `kingsauth secret`: prints a new random value (32 random bytes). It writes
// nothing: you put the value where your app keeps its settings.
import { newSecret, type Ctx } from "./util.ts";

export async function secretCommand(ctx: Ctx) {
  ctx.out(newSecret());
  return 0;
}
