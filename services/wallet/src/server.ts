// The program the container runs. All settings come from environment
// variables; see config.ts for the list. A missing or wrong setting is
// reported once, with every other problem, and the process exits with 1.
import { ConfigError } from "./config.ts";
import { createLogger } from "./log.ts";
import { start } from "./service.ts";

const log = createLogger();
try {
  const running = await start(process.env, { log });
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => running.stop(sig).then(() => process.exit(0), () => process.exit(1)));
  }
  process.on("unhandledRejection", (e) => log.error("unhandled rejection", { error: e }));
} catch (e) {
  if (e instanceof ConfigError) log.error("the wallet service cannot start", { problems: e.problems });
  else log.error("the wallet service cannot start", { error: e });
  process.exit(1);
}
