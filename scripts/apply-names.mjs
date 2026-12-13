#!/usr/bin/env node
// Writes the package names from packages/names.json into every place that
// needs them. With --check it changes nothing and fails if any place is out
// of date, which is how CI catches a hand-edited name.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");
const names = JSON.parse(readFileSync(join(root, "packages/names.json"), "utf8"));
const problems = [];

function write(path, text) {
  const file = join(root, path);
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (current === text) return;
  if (check) problems.push(`${path} is out of date`);
  else writeFileSync(file, text);
}

function editJSON(path, edit) {
  const json = JSON.parse(readFileSync(join(root, path), "utf8"));
  edit(json);
  write(path, JSON.stringify(json, null, 2) + "\n");
}

editJSON("packages/kingsauth/package.json", (p) => { p.name = names.core; });
editJSON("packages/kingsauth-enterprise/package.json", (p) => {
  p.name = names.enterprise;
  p.peerDependencies = { [names.core]: p.peerDependencies ? Object.values(p.peerDependencies)[0] : "*" };
});

write("packages/kingsauth/src/names.ts",
`// Generated from packages/names.json by scripts/apply-names.mjs. Do not edit.
export const corePackage = ${JSON.stringify(names.core)};
export const enterprisePackage = ${JSON.stringify(names.enterprise)};
`);

write("packages/kingsauth-enterprise/src/names.ts",
`// Generated from packages/names.json by scripts/apply-names.mjs. Do not edit.
export const enterprisePackage = ${JSON.stringify(names.enterprise)};
`);

// Every install command in the docs must name a real package.
const known = new Set([names.core, names.enterprise]);
const docs = [join(root, "README.md"), join(root, "packages/kingsauth/README.md")];
for (const dir of ["docs", "packages/kingsauth-enterprise"]) {
  const abs = join(root, dir);
  if (!existsSync(abs)) continue;
  for (const f of readdirSync(abs, { recursive: true })) {
    if (String(f).endsWith(".md") && !String(f).includes("node_modules")) docs.push(join(abs, String(f)));
  }
}
for (const file of docs.filter(existsSync)) {
  for (const m of readFileSync(file, "utf8").matchAll(/npm (?:install|i|add) ([^\s`]+)/g)) {
    if (/^(@[\w-]+\/)?[A-Za-z][\w.-]*$/.test(m[1]) && !known.has(m[1])) problems.push(`${file.slice(root.length + 1)} tells people to install "${m[1]}", which is not in names.json`);
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error("Run `node scripts/apply-names.mjs` to fix generated files.");
  process.exit(1);
}
console.log(check ? "package names are in sync" : "package names applied");
