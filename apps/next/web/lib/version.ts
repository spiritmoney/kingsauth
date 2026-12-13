import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The version shown in the top bar of the docs and in the footer: the
// kingsauth package's own, without the phase suffix.
function read(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(resolve(process.cwd(), "../../.."), "packages/kingsauth/package.json"), "utf8")) as { version: string };
    return pkg.version.replace(/-.*/, "");
  } catch {
    return "0.1.0";
  }
}
export const siteVersion = read();
