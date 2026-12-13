// The enterprise add-on for KingsAuth. It carries one file, the enterprise
// engine, and tells the core package where to find it. The core package
// loads it, instead of its own engine, when auth.ts configures SAML, SCIM,
// the OpenID Connect provider, log drains or Sentinel.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { enterprisePackage } from "./names.ts";

const here = dirname(fileURLToPath(import.meta.url));

export interface EngineFiles {
  wasm: string;
  sha256: string;
  packageName: string;
}

/** Where the enterprise engine and its checksum are. Used by the core package. */
export function engineFiles(): EngineFiles {
  const dist = [join(here, "..", "dist"), join(here, "..", "..", "dist")].find((d) => existsSync(join(d, "engine-enterprise.wasm")));
  if (!dist) throw new Error(`kingsauth: the enterprise engine file is missing. Reinstall with \`npm install ${enterprisePackage}\`.`);
  return {
    packageName: enterprisePackage,
    wasm: join(dist, "engine-enterprise.wasm"),
    sha256: join(dist, "engine-enterprise.wasm.sha256"),
  };
}
