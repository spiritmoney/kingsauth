// Edits to the developer's own files, done with a real parser. The file is
// parsed into a syntax tree, the tree tells us exactly where the new text
// belongs, and the text is put in at that spot. Nothing else in the file is
// touched, so formatting and comments stay as they were. When the file is
// not shaped the way we expect, or does not parse, we change nothing
// (`Unsafe`) and the caller prints the text to paste instead.
import type { CallExpression, File, Node, ObjectExpression, ObjectProperty } from "@babel/types";
import { envName } from "./wallet-checks.ts";

/** The file cannot be changed safely. Nothing was written. */
export class Unsafe extends Error {}

export async function parseModule(text: string, file: string): Promise<File> {
  const { parse } = await import("@babel/parser");
  const ts = /\.[cm]?tsx?$/.test(file);
  try {
    return parse(text, {
      sourceType: "unambiguous",
      allowReturnOutsideFunction: true,
      plugins: ts ? ["typescript", "jsx"] : ["jsx"],
    }) as unknown as File;
  } catch (err) {
    throw new Unsafe(`${file} could not be read as code: ${(err as Error).message}`);
  }
}

function* children(node: Node): Generator<Node> {
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments" || key === "extra") continue;
    if (Array.isArray(value)) for (const v of value) { if (v && typeof (v as Node).type === "string") yield v as Node; }
    else if (value && typeof (value as Node).type === "string") yield value as Node;
  }
}

function find(node: Node, test: (n: Node) => boolean, out: Node[] = []): Node[] {
  if (test(node)) out.push(node);
  for (const c of children(node)) find(c, test, out);
  return out;
}

const keyName = (p: ObjectProperty | Node): string | undefined => {
  const n = p as any;
  if (n.type !== "ObjectProperty" && n.type !== "ObjectMethod") return undefined;
  if (n.computed) return undefined;
  if (n.key.type === "Identifier") return n.key.name;
  if (n.key.type === "StringLiteral") return n.key.value;
  return undefined;
};

const lineStart = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;

/** The whitespace in front of the line a node starts on, when the node is the first thing on it. */
function ownLineIndent(text: string, node: Node): string | undefined {
  const start = lineStart(text, node.start!);
  const before = text.slice(start, node.start!);
  return /^[ \t]*$/.test(before) ? before : undefined;
}

/** The indentation of the line a node starts on, whatever else is on it. */
function lineIndent(text: string, node: Node): string {
  const start = lineStart(text, node.start!);
  return /^[ \t]*/.exec(text.slice(start))![0];
}

/** One indent step: the difference between a parent line and its first child line. */
function indentUnit(parent: string, child: string): string {
  return child.length > parent.length && child.startsWith(parent) ? child.slice(parent.length) : "  ";
}

export interface Edit { at: number; text: string }

export function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/**
 * Puts new property lines after the last property of an object that has its
 * properties one per line. Adds a comma after the last property when it has
 * none. Returns the edits; anything unusual is `Unsafe`.
 */
function appendToObject(text: string, obj: ObjectExpression, lines: (indent: string, unit: string) => string[], parentIndent: string): { edits: Edit[]; added: string[] } {
  const props = obj.properties;
  if (!props.length) throw new Unsafe("an empty object");
  const last = props[props.length - 1];
  const indent = ownLineIndent(text, last);
  if (indent === undefined) throw new Unsafe("properties are not one per line");
  const unit = indentUnit(parentIndent, indent);
  let i = last.end!;
  while (text[i] === " " || text[i] === "\t") i++;
  const hasComma = text[i] === ",";
  if (hasComma) i++;
  const rest = /^[ \t]*(\/\/[^\n]*?|\/\*[^\n]*?\*\/[ \t]*)?(?=\r?\n)/.exec(text.slice(i));
  if (!rest) throw new Unsafe("the last property shares its line with other code");
  const eol = i + rest[0].length;
  const added = lines(indent, unit);
  const nl = text.slice(eol, eol + 2) === "\r\n" ? "\r\n" : "\n";
  const edits: Edit[] = [{ at: eol, text: added.map((l) => nl + l).join("") }];
  if (!hasComma) edits.push({ at: last.end!, text: "," });
  return { edits, added };
}

// ---- wallets ----

/** How this file reads an environment value: `process.env.X`, `env.X` (SvelteKit) or `import.meta.env.X` (Astro). */
export function envReader(text: string): (name: string) => string {
  if (text.includes("$env/dynamic/private")) return (n) => `env.${n}`;
  if (/import\.meta\.env\./.test(text) && !/process\.env\./.test(text)) return (n) => `import.meta.env.${n}`;
  return (n) => `process.env.${n}`;
}

/** The quote the file uses for its import lines. */
export function quoteStyle(text: string): string {
  const m = /^\s*import\s[^\n]*?(["'])/m.exec(text);
  return m ? m[1] : '"';
}

const chainLine = (i: string, c: string, env: (n: string) => string, q: string) => `${i}${q}${c}${q}: { rpcUrl: ${env(envName(c, "RPC_URL"))} },`;

function chainsLines(i: string, u: string, chains: string[], env: (n: string) => string, q: string): string[] {
  return [`${i}chains: {`, ...chains.map((c) => chainLine(i + u, c, env, q)), `${i}},`];
}

export function walletsLines(i: string, u: string, chains: string[], env: (n: string) => string, q: string): string[] {
  return [`${i}wallets: {`, `${i}${u}walletKey: ${env("KINGSAUTH_WALLET_KEY")},`, ...chainsLines(i + u, u, chains, env, q), `${i}},`];
}

export interface WalletsChange {
  text: string;
  /** The lines that were added, as they now read in the file. */
  added: string[];
  /** The chains that were not there before. */
  chains: string[];
  /** The key was not set in the file before. */
  keyAdded: boolean;
}

export function kingsAuthOptions(ast: File, file: string): ObjectExpression {
  const calls = find(ast as unknown as Node, (n) => n.type === "CallExpression" && (n as CallExpression).callee.type === "Identifier" && ((n as CallExpression).callee as any).name === "kingsAuth") as CallExpression[];
  if (calls.length !== 1) throw new Unsafe(calls.length ? `${file} calls kingsAuth() more than once` : `${file} has no kingsAuth({ ... }) call`);
  const arg = calls[0].arguments[0];
  if (!arg || arg.type !== "ObjectExpression") throw new Unsafe("kingsAuth() is not given an object written in place");
  return arg;
}

/** Adds the wallets settings, or only what is missing from them. Returns undefined when everything is there already. */
export async function addWallets(text: string, file: string, chains: string[]): Promise<WalletsChange | undefined> {
  const ast = await parseModule(text, file);
  const root = kingsAuthOptions(ast, file);
  const env = envReader(text);
  const q = quoteStyle(text);
  if (root.properties.some((p) => p.type === "SpreadElement")) throw new Unsafe("the settings use a spread");
  const rootIndent = lineIndent(text, root);
  const edits: Edit[] = [];
  const added: string[] = [];
  let newChains = chains;
  let keyAdded = true;
  const push = (r: { edits: Edit[]; added: string[] }) => { edits.push(...r.edits); added.push(...r.added); };

  const wallets = root.properties.find((p) => keyName(p) === "wallets") as ObjectProperty | undefined;
  if (!wallets) {
    push(appendToObject(text, root, (i, u) => walletsLines(i, u, chains, env, q), rootIndent));
  } else {
    const w = wallets.value;
    if (w.type !== "ObjectExpression") throw new Unsafe("wallets is not an object written in place");
    if (w.properties.some((p) => p.type === "SpreadElement")) throw new Unsafe("wallets uses a spread");
    const wIndent = lineIndent(text, wallets);
    const hasKey = w.properties.some((p) => keyName(p) === "walletKey");
    keyAdded = !hasKey;
    const chainsProp = w.properties.find((p) => keyName(p) === "chains") as ObjectProperty | undefined;
    // Existing entries are never changed: only what is missing is added.
    if (!chainsProp) {
      push(appendToObject(text, w, (i, u) => [...(hasKey ? [] : [`${i}walletKey: ${env("KINGSAUTH_WALLET_KEY")},`]), ...chainsLines(i, u, chains, env, q)], wIndent));
    } else {
      const c = chainsProp.value;
      if (c.type !== "ObjectExpression") throw new Unsafe("wallets.chains is not an object written in place");
      if (c.properties.some((p) => p.type === "SpreadElement")) throw new Unsafe("wallets.chains uses a spread");
      const have = new Set(c.properties.map((p) => keyName(p)));
      newChains = chains.filter((x) => !have.has(x));
      if (newChains.length) push(appendToObject(text, c, (i) => newChains.map((x) => chainLine(i, x, env, q)), lineIndent(text, chainsProp)));
      if (!hasKey) push(appendToObject(text, w, (i) => [`${i}walletKey: ${env("KINGSAUTH_WALLET_KEY")},`], wIndent));
    }
  }
  if (!edits.length) return undefined;
  const out = applyEdits(text, edits);
  await parseModule(out, file); // the result must still be code
  return { text: out, added, chains: newChains, keyAdded };
}

// ---- email, passkeys, two-step ----

export interface Change {
  text: string;
  /** The lines that were added, as they now read in the file (imports first). */
  added: string[];
}

interface ImportWanted { spec: string; names: string[] }

/** Edits that make sure the names are imported from the module, and the lines that are new. */
function importEdits(text: string, ast: File, want: ImportWanted): { edits: Edit[]; added: string[] } {
  const body = ast.program.body as any[];
  const imports = body.filter((n) => n.type === "ImportDeclaration");
  if (!imports.length && /\brequire\(/.test(text)) throw new Unsafe("this file uses require, not import");
  const decls = imports.filter((n) => n.source.value === want.spec && n.importKind !== "type");
  const have = new Set<string>();
  for (const d of decls) for (const sp of d.specifiers) if (sp.type === "ImportSpecifier") have.add(sp.imported.name ?? sp.imported.value);
  const missing = want.names.filter((n) => !have.has(n));
  if (!missing.length) return { edits: [], added: [] };
  const named = decls.find((d) => d.specifiers.some((sp: any) => sp.type === "ImportSpecifier"));
  if (named) {
    const last = [...named.specifiers].reverse().find((sp: any) => sp.type === "ImportSpecifier");
    const insert = ", " + missing.join(", ");
    const line = text.slice(named.start, last.end) + insert + text.slice(last.end, named.end);
    return { edits: [{ at: last.end, text: insert }], added: line.split("\n") };
  }
  const q = quoteStyle(text);
  const semi = imports.length ? (text[imports[imports.length - 1].end - 1] === ";" ? ";" : "") : ";";
  const line = `import { ${missing.join(", ")} } from ${q}${want.spec}${q}${semi}`;
  const at = imports.length ? imports[imports.length - 1].end : 0;
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  return { edits: [{ at, text: imports.length ? nl + line : line + nl }], added: [line] };
}

interface RootContext {
  text: string;
  root: ObjectExpression;
  rootIndent: string;
  env: (name: string) => string;
  q: string;
  /** This import is needed when something is added. */
  need: (w: ImportWanted) => void;
  /** Adds property lines at the end of an object. */
  append: (obj: ObjectExpression, lines: (indent: string, unit: string) => string[], parentIndent: string) => void;
  /** The property of the settings with this name, if there is one. */
  prop: (obj: ObjectExpression, name: string) => ObjectProperty | undefined;
}

/** The skeleton of every edit to the settings: parse, let `edit` say what to add, apply, check the result still parses. */
async function editSettings(text: string, file: string, edit: (c: RootContext) => void): Promise<Change | undefined> {
  const ast = await parseModule(text, file);
  const root = kingsAuthOptions(ast, file);
  if (root.properties.some((p) => p.type === "SpreadElement")) throw new Unsafe("the settings use a spread");
  const edits: Edit[] = [];
  const objectAdded: string[] = [];
  const imports: ImportWanted[] = [];
  const c: RootContext = {
    need: (w) => { imports.push(w); },
    text, root, rootIndent: lineIndent(text, root), env: envReader(text), q: quoteStyle(text),
    append(obj, lines, parentIndent) {
      const r = appendToObject(text, obj, lines, parentIndent);
      edits.push(...r.edits);
      objectAdded.push(...r.added);
    },
    prop(obj, name) {
      if (obj.properties.some((p) => p.type === "SpreadElement")) throw new Unsafe("an object here uses a spread");
      return obj.properties.find((p) => keyName(p) === name) as ObjectProperty | undefined;
    },
  };
  edit(c);
  if (!objectAdded.length) return undefined;
  const importAdded: string[] = [];
  for (const w of imports) {
    const r = importEdits(text, ast, w);
    edits.push(...r.edits);
    importAdded.push(...r.added);
  }
  const out = applyEdits(text, edits);
  await parseModule(out, file);
  return { text: out, added: [...importAdded, ...objectAdded] };
}

export type MailProvider = "resend" | "smtp" | "console";
export const mailProviders: MailProvider[] = ["resend", "smtp", "console"];
export type MailExtra = "codes" | "links" | "verify";
export const mailExtras: MailExtra[] = ["codes", "links", "verify"];

const providerCall = (p: MailProvider, env: (n: string) => string) =>
  p === "resend" ? `resend({ apiKey: ${env("RESEND_API_KEY")} })`
  : p === "smtp" ? `smtp({ url: ${env("SMTP_URL")} })`
  : "consoleMailer()";

/** The email names the provider needs in the environment. */
export const mailEnvNames = (p: MailProvider): string[] =>
  p === "resend" ? ["RESEND_API_KEY", "MAIL_FROM"] : p === "smtp" ? ["SMTP_URL", "MAIL_FROM"] : [];

const extraLine = (x: MailExtra, i: string) => x === "codes" ? `${i}codes: true,` : x === "links" ? `${i}links: true,` : `${i}verifyOnSignUp: true,`;
const extraKey = (x: MailExtra) => x === "verify" ? "verifyOnSignUp" : x;

export function emailLines(i: string, u: string, provider: MailProvider, extras: MailExtra[], env: (n: string) => string): string[] {
  return [
    `${i}email: {`,
    `${i}${u}provider: ${providerCall(provider, env)},`,
    ...(provider === "console" ? [] : [`${i}${u}from: ${env("MAIL_FROM")},`]),
    ...extras.map((x) => extraLine(x, i + u)),
    `${i}},`,
  ];
}

const providerImport = (p: MailProvider): ImportWanted => ({ spec: "kingsauth/plugins", names: [p === "console" ? "consoleMailer" : p] });

/** Adds the email settings, or only what is missing from them. Undefined when it is all there. */
export function addEmail(text: string, file: string, provider: MailProvider, extras: MailExtra[] = []): Promise<Change | undefined> {
  return editSettings(text, file, (c) => {
    const email = c.prop(c.root, "email");
    if (!email) {
      c.need(providerImport(provider));
      c.append(c.root, (i, u) => emailLines(i, u, provider, extras, c.env), c.rootIndent);
      return;
    }
    const obj = email.value;
    if (obj.type !== "ObjectExpression") throw new Unsafe("email is not an object written in place");
    if (c.prop(obj, "mailer")) throw new Unsafe("email.mailer (the older key) is already set; replace it with provider");
    const hasProvider = !!c.prop(obj, "provider");
    const hasFrom = !!c.prop(obj, "from");
    const lines: ((i: string, u: string) => string[])[] = [];
    if (!hasProvider) {
      c.need(providerImport(provider));
      lines.push((i) => [`${i}provider: ${providerCall(provider, c.env)},`]);
    }
    if (!hasFrom && provider !== "console" && !(hasProvider && /consoleMailer/.test(c.text.slice(email.start!, email.end!)))) lines.push((i) => [`${i}from: ${c.env("MAIL_FROM")},`]);
    for (const x of extras) if (!c.prop(obj, extraKey(x))) lines.push((i) => [extraLine(x, i)]);
    if (lines.length) c.append(obj, (i, u) => lines.flatMap((l) => l(i, u)), lineIndent(c.text, email));
  });
}

export function passkeysLines(i: string, u: string, domain: string, appName: string | undefined, q: string): string[] {
  return [`${i}passkeys: {`, `${i}${u}domain: ${q}${domain}${q},`, ...(appName ? [`${i}${u}appName: ${q}${appName.replace(/["'\\]/g, "")}${q},`] : []), `${i}},`];
}

export function addPasskeys(text: string, file: string, domain: string, appName?: string): Promise<Change | undefined> {
  return editSettings(text, file, (c) => {
    if (c.prop(c.root, "passkey")) throw new Unsafe("passkey (the older key) is already set; replace it with passkeys: { domain }");
    const p = c.prop(c.root, "passkeys");
    if (!p) return c.append(c.root, (i, u) => passkeysLines(i, u, domain, appName, c.q), c.rootIndent);
    if (p.value.type !== "ObjectExpression") throw new Unsafe("passkeys is not an object written in place");
    if (!c.prop(p.value, "domain")) c.append(p.value, (i) => [`${i}domain: ${c.q}${domain}${c.q},`], lineIndent(c.text, p));
  });
}

export function twoStepLines(i: string, appName: string | undefined, q: string): string[] {
  return [appName ? `${i}twoStep: { appName: ${q}${appName.replace(/["'\\]/g, "")}${q} },` : `${i}twoStep: {},`];
}

export function addTwoStep(text: string, file: string, appName?: string): Promise<Change | undefined> {
  return editSettings(text, file, (c) => {
    if (c.prop(c.root, "twoFactor")) throw new Unsafe("twoFactor (the older key) is already set; replace it with twoStep");
    if (c.prop(c.root, "twoStep")) return;
    c.append(c.root, (i) => twoStepLines(i, appName, c.q), c.rootIndent);
  });
}

// ---- start-up files ----

/** Adds `import "<spec>";` after the file's last import, or at the top. Nothing changes when the file already imports it. */
export async function addSideEffectImport(text: string, file: string, spec: string): Promise<string | undefined> {
  const ast = await parseModule(text, file);
  const imports = ast.program.body.filter((n) => n.type === "ImportDeclaration") as any[];
  if (imports.some((n) => n.source.value === spec)) return undefined;
  const q = quoteStyle(text);
  const line = `import ${q}${spec}${q};`;
  const out = imports.length
    ? applyEdits(text, [{ at: imports[imports.length - 1].end, text: `\n${line}` }])
    : `${line}\n${text}`;
  await parseModule(out, file);
  return out;
}

/**
 * Next.js: makes `register()` in instrumentation.ts import the auth file on
 * the Node runtime. Next calls register() when the server starts, so the
 * start-up checks run then and not on the first request.
 */
export async function addRegisterImport(text: string, file: string, spec: string): Promise<string | undefined> {
  const ast = await parseModule(text, file);
  const q = quoteStyle(text);
  const body = ast.program.body as any[];
  let fn: any;
  for (const n of body) {
    const d = n.type === "ExportNamedDeclaration" ? n.declaration : n;
    if (d?.type === "FunctionDeclaration" && d.id?.name === "register") fn = d;
    if (d?.type === "VariableDeclaration") {
      for (const v of d.declarations) {
        if (v.id?.name === "register" && (v.init?.type === "ArrowFunctionExpression" || v.init?.type === "FunctionExpression")) fn = v.init;
      }
    }
  }
  const importLine = `await import(${q}${spec}${q});`;
  if (!fn) {
    if (body.some((n) => n.type === "ExportDefaultDeclaration")) throw new Unsafe("there is no register() function to add to");
    const unit = "  ";
    const add = `export async function register() {\n${unit}if (process.env.NEXT_RUNTIME === ${q}nodejs${q}) {\n${unit}${unit}${importLine}\n${unit}}\n}\n`;
    const out = text + (text === "" || text.endsWith("\n") ? "" : "\n") + (text === "" ? "" : "\n") + add;
    await parseModule(out, file);
    return out;
  }
  if (fn.body.type !== "BlockStatement") throw new Unsafe("register() is not written with a body in braces");
  if (text.slice(fn.body.start, fn.body.end).includes(spec)) return undefined;
  const edits: Edit[] = [];
  if (!fn.async) edits.push({ at: fn.start, text: "async " });
  const fnIndent = lineIndent(text, fn);
  const first = fn.body.body[0];
  const inner = first ? (ownLineIndent(text, first) ?? fnIndent + "  ") : fnIndent + "  ";
  const unit = indentUnit(fnIndent, inner);
  const node = (fn.body.body as any[]).find((s) => s.type === "IfStatement" && /NEXT_RUNTIME\s*===?\s*["']nodejs["']/.test(text.slice(s.test.start, s.test.end)) && s.consequent.type === "BlockStatement");
  if (node) {
    const cons = node.consequent;
    const firstIn = cons.body[0];
    const ind = firstIn ? (ownLineIndent(text, firstIn) ?? inner + unit) : inner + unit;
    edits.push({ at: cons.start + 1, text: `\n${ind}${importLine}` });
  } else {
    edits.push({ at: fn.body.start + 1, text: `\n${inner}if (process.env.NEXT_RUNTIME === ${q}nodejs${q}) {\n${inner}${unit}${importLine}\n${inner}}` });
  }
  const out = applyEdits(text, edits);
  await parseModule(out, file);
  return out;
}
