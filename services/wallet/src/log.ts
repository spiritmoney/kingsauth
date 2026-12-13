// Structured logs: one JSON object per line on stdout (errors on stderr), so
// any host's log viewer can search them. Values whose names look like secrets
// are never written.

export type Level = "debug" | "info" | "warn" | "error";
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const secretName = /token|secret|seed|password|authorization|cookie|api[-_]?key|private[-_]?key/i;

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

export function redact(fields: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (secretName.test(k)) out[k] = "[hidden]";
    else if (v instanceof Error) out[k] = v.message;
    else out[k] = v;
  }
  return out;
}

export function createLogger(opts: { level?: Level; write?: (line: string, level: Level) => void; now?: () => number } = {}): Logger {
  const min = order[opts.level ?? "info"];
  const now = opts.now ?? Date.now;
  const write = opts.write ?? ((line, level) => (level === "error" || level === "warn" ? process.stderr : process.stdout).write(line + "\n"));
  const log = (level: Level) => (msg: string, fields?: Record<string, unknown>) => {
    if (order[level] < min) return;
    write(JSON.stringify({ time: new Date(now()).toISOString(), level, msg, ...redact(fields) }), level);
  };
  return { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") };
}
