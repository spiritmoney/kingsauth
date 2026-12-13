#!/usr/bin/env node
// The browser runs the device part of each wallet key from wallet.wasm. Put the
// copy that belongs to this version of kingsauth where the app serves files from.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const from = resolve(process.cwd(), "../../packages/kingsauth/dist/wallet.wasm");
if (!existsSync(from)) { console.error("wallet.wasm is not built. Run `npm run build -w kingsauth` from the repository root."); process.exit(1); }
mkdirSync(resolve(process.cwd(), "public"), { recursive: true });
copyFileSync(from, resolve(process.cwd(), "public/wallet.wasm"));
console.log("wallet.wasm copied to public/");
