// Preload for a test: records every file call that names a path starting with
// ".env", so a test can fail when a command touches an env file.
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const log = process.env.NO_ENV_LOG;
let busy = false;
const record = fs.appendFileSync;
const named = (p) => (typeof p === "string" || p instanceof URL || Buffer.isBuffer(p)) && /(^|[\\/])\.env[^\\/]*$/.test(String(p));
const watch = (target, names) => {
  for (const name of names) {
    const orig = target[name];
    if (typeof orig !== "function") continue;
    const two = /^(copyFile|rename)/.test(name);
    target[name] = function (...args) {
      const hit = named(args[0]) ? args[0] : two && named(args[1]) ? args[1] : undefined;
      if (hit !== undefined && !busy) {
        busy = true;
        try { record(log, `${name} ${String(hit)}\n`); } finally { busy = false; }
      }
      return orig.apply(this, args);
    };
  }
};
const calls = ["readFileSync", "readFile", "writeFileSync", "writeFile", "appendFileSync", "appendFile", "openSync", "open", "existsSync", "statSync", "lstatSync", "stat", "lstat", "access", "accessSync", "createReadStream", "createWriteStream", "copyFileSync", "copyFile", "renameSync", "rename", "unlinkSync", "unlink", "rmSync", "rm", "readdirSync", "opendirSync"];
watch(fs, calls);
watch(fsp, ["readFile", "writeFile", "appendFile", "open", "stat", "lstat", "access", "copyFile", "rename", "unlink", "rm"]);
syncBuiltinESMExports();
process.loadEnvFile = () => { record(log, "loadEnvFile\n"); };
