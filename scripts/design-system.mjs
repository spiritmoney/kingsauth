#!/usr/bin/env node
// design-system/ is the one source for tokens, fonts, logos and component CSS.
// The apps hold copies and never edit them.
//
//   node scripts/design-system.mjs sync    copy the source into the dashboard, the Next.js apps and the wallet demo (docs copies it when it builds)
//   node scripts/design-system.mjs check   fail when a copy differs from the source (CI runs this)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "design-system");

// source path (inside design-system/) -> path inside an app's copy folder
export const files = {
  "tokens.css": "tokens.css",
  "components/bundle.css": "components.css",
  "fonts/Inter-Latin.woff2": "fonts/Inter-Latin.woff2",
  "fonts/JetBrainsMono-Latin.woff2": "fonts/JetBrainsMono-Latin.woff2",
  "logos/kingsauth-mark-black.svg": "logos/kingsauth-mark-black.svg",
  "logos/kingsauth-mark-white.svg": "logos/kingsauth-mark-white.svg",
};
// Where the committed copies live.
export const copies = [
  join(root, "apps/dashboard/public/ds"),
  join(root, "apps/next/web/public/ds"),
  join(root, "examples/next-wallet-demo/public/ds"),
];

export function copyInto(dir) {
  rmSync(dir, { recursive: true, force: true });
  for (const [from, to] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, to)), { recursive: true });
    cpSync(join(src, from), join(dir, to));
  }
}
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function listing(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listing(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]));
}
/** Problems with one copy folder; empty when it matches the source. */
export function problems(dir) {
  const out = [];
  if (!existsSync(dir)) return [`${dir} is missing`];
  for (const [from, to] of Object.entries(files)) {
    const copy = join(dir, to);
    if (!existsSync(copy)) out.push(`${to} is missing`);
    else if (sha(copy) !== sha(join(src, from))) out.push(`${to} differs from design-system/${from}`);
  }
  for (const f of listing(dir)) if (!Object.values(files).includes(f)) out.push(`${f} is not part of the design system`);
  return out.map((p) => `${dir.replace(root + "/", "")}: ${p}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === "sync") {
    for (const d of copies) copyInto(d);
    console.log(`design system copied into ${copies.length} place(s)`);
  } else if (mode === "check") {
    const bad = copies.flatMap(problems);
    if (bad.length) {
      console.error("The design system copies are out of step with design-system/. Never edit them in an app: change design-system/, then run `node scripts/design-system.mjs sync`.\n  " + bad.join("\n  "));
      process.exit(1);
    }
    console.log("design system copies match");
  } else {
    console.error("usage: design-system.mjs sync | check");
    process.exit(2);
  }
}
