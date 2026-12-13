// `kingsauth init`: adds KingsAuth to an app. Detects the framework from
// package.json, writes the auth file, the /api/auth/* mount and the start-up
// file, installs what is missing and prints the values to put in your
// environment. Never overwrites a file and never touches an env file.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, sep } from "node:path";
import { CHAINS, chainKeyFailure, envName, REASON_MAINNET } from "./wallet-checks.ts";
import { walletsLines } from "./codemod.ts";
import { planStartupFile } from "./startup-file.ts";
import { printEnv } from "./add.ts";
import { ask, confirm, newSecret, readPackageJson, UsageError, type Ctx } from "./util.ts";

export const frameworks = ["next", "sveltekit", "nuxt", "astro", "hono", "express", "node", "other"] as const;
export type Framework = (typeof frameworks)[number];

const ports: Record<Framework, number> = {
  next: 3000, sveltekit: 5173, nuxt: 3000, astro: 4321, hono: 3000, express: 3000, node: 3000, other: 3000,
};

export function detectFramework(pkg: any): Framework {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (deps.next) return "next";
  if (deps["@sveltejs/kit"]) return "sveltekit";
  if (deps.nuxt) return "nuxt";
  if (deps.astro) return "astro";
  if (deps.hono) return "hono";
  if (deps.express) return "express";
  return "other";
}

interface Plan {
  framework: Framework;
  ts: boolean;
  /** Extension for files we write: .ts, .js or .mjs. */
  ext: string;
  /** Extension to put on relative imports in plain Node code ("" for bundlers). */
  importExt: string;
  cjs: boolean;
  authFile: string;
}

function makePlan(cwd: string, pkg: any, framework: Framework): Plan {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const ts = existsSync(join(cwd, "tsconfig.json")) || !!deps.typescript;
  const cjs = pkg?.type !== "module";
  const ext = ts ? ".ts" : cjs && ["node", "express", "hono", "other"].includes(framework) ? ".mjs" : ".js";
  const bundled = ["next", "sveltekit", "nuxt", "astro"].includes(framework);
  // Node runs .ts files itself and needs the real extension; tsx and
  // ts-node accept .js for .ts files.
  const importExt = bundled ? "" : ts ? (deps.tsx || deps["ts-node"] ? ".js" : ".ts") : ext;
  const src = existsSync(join(cwd, "src")) ? "src/" : "";
  const authFile = {
    next: `${src}lib/auth${ext}`,
    sveltekit: `src/lib/server/auth${ext}`,
    nuxt: `server/utils/auth${ext}`,
    astro: `src/lib/auth${ext}`,
  }[framework as string] ?? `${src}auth${ext}`;
  return { framework, ts, ext, importExt, cjs, authFile };
}

function envAccess(p: Plan): { head: string; get: (k: string) => string } {
  switch (p.framework) {
    case "sveltekit":
      return { head: 'import { env } from "$env/dynamic/private";\n', get: (k) => `env.${k}` };
    case "astro":
      return { head: "", get: (k) => `import.meta.env.${k}` };
    case "next":
    case "nuxt":
      return { head: "", get: (k) => `process.env.${k}` };
    default:
      // Plain Node does not read .env by itself.
      return { head: "try {\n  process.loadEnvFile();\n} catch {}\n\n", get: (k) => `process.env.${k}` };
  }
}

export function authFileContent(p: Plan, kc?: { apiKey: boolean }, walletChains: string[] = []): string {
  const env = envAccess(p);
  const bang = p.ts ? "!" : "";
  return `// KingsAuth configuration. Every option: node_modules/kingsauth/docs/config.md
import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import pg from "pg";
${env.head ? "\n" + env.head.trimEnd() + "\n" : ""}
const baseURL = ${env.get("KINGSAUTH_URL")} ?? "http://localhost:${ports[p.framework]}";

export const auth = kingsAuth({
  baseURL,
  secret: ${env.get("KINGSAUTH_SECRET")}${bang},
  trustedOrigins: [baseURL],
  database: pgAdapter(new pg.Pool({ connectionString: ${env.get("DATABASE_URL")} })),
  emailAndPassword: { enabled: true },${kc ? `
  kingschat: {
    clientId: ${env.get("KINGSCHAT_CLIENT_ID")}${bang},${kc.apiKey ? `
    apiKey: ${env.get("KINGSCHAT_API_KEY")}, // server only; never give it a public prefix` : ""}
  },` : ""}${walletChains.length ? "\n" + walletsLines("  ", "  ", walletChains, env.get, '"').join("\n") : ""}
});
`;
}

function importPath(from: string, to: string, ext: string, stripExt: string): string {
  let r = relative(dirname(from), to).split(sep).join("/");
  if (!r.startsWith(".")) r = "./" + r;
  return r.slice(0, -stripExt.length) + ext;
}

interface Mount {
  file?: string;
  content?: string;
  /** Edit an existing file in place instead. */
  edit?: { file: string; content: string };
  manual?: string[];
}

function findEntry(cwd: string, pkg: any, pattern: RegExp): string[] {
  const names = new Set<string>();
  if (typeof pkg?.main === "string") names.add(pkg.main);
  for (const s of Object.values(pkg?.scripts ?? {}) as string[]) {
    for (const m of s.matchAll(/([\w./-]+\.(?:[cm]?[jt]s))\b/g)) names.add(m[1].replace(/^\.\//, ""));
  }
  for (const d of ["", "src/"]) for (const b of ["server", "index", "app", "main"]) for (const e of [".ts", ".js", ".mjs"]) names.add(d + b + e);
  return [...names].filter((n) => existsSync(join(cwd, n)) && pattern.test(readFileSync(join(cwd, n), "utf8")));
}

/** Puts the import lines after the file's last top-level import, and the mount line after `anchor`. */
function insertInto(text: string, imports: string[], anchor: RegExp, mount: string): string | undefined {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => anchor.test(l));
  if (at < 0 || !/\)\s*;?\s*$/.test(lines[at])) return undefined;
  const indent = /^\s*/.exec(lines[at])![0];
  lines.splice(at + 1, 0, indent + mount);
  let lastImport = -1;
  lines.forEach((l, i) => { if (/^(import\s|const .*=\s*require\()/.test(l) && i < at) lastImport = i; });
  lines.splice(lastImport + 1, 0, ...imports);
  return lines.join("\n");
}

function planMount(cwd: string, pkg: any, p: Plan): Mount {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const src = existsSync(join(cwd, "src")) ? "src/" : "";
  const imp = (from: string) => importPath(from, p.authFile, p.importExt, p.ext);
  switch (p.framework) {
    case "next": {
      const pagesOnly = !existsSync(join(cwd, src + "app")) && existsSync(join(cwd, src + "pages"));
      if (pagesOnly) {
        const file = `${src}pages/api/auth/[...all]${p.ext}`;
        return {
          file,
          content: `import { toNodeHandler } from "kingsauth";\nimport { auth } from "${imp(file)}";\n\nexport const config = { api: { bodyParser: false } };\nexport default toNodeHandler(auth.handler);\n`,
        };
      }
      const file = `${src}app/api/auth/[...all]/route${p.ext}`;
      return {
        file,
        content: `import { auth } from "${imp(file)}";\n\nexport const runtime = "nodejs";\nexport const GET = (request${p.ts ? ": Request" : ""}) => auth.handler(request);\nexport const POST = (request${p.ts ? ": Request" : ""}) => auth.handler(request);\n`,
      };
    }
    case "sveltekit": {
      const file = `src/routes/api/auth/[...all]/+server${p.ext}`;
      const t = p.ts ? ": { request: Request }" : "";
      return {
        file,
        content: `import { auth } from "$lib/server/auth";\n\nexport const GET = ({ request }${t}) => auth.handler(request);\nexport const POST = ({ request }${t}) => auth.handler(request);\n`,
      };
    }
    case "nuxt": {
      const file = `server/api/auth/[...all]${p.ext}`;
      return {
        file,
        content: `import { auth } from "${imp(file)}";\n\nexport default defineEventHandler((event) => auth.handler(toWebRequest(event)));\n`,
      };
    }
    case "astro": {
      const file = `src/pages/api/auth/[...all]${p.ext}`;
      return {
        file,
        content: `import { auth } from "${imp(file)}";\n\nexport const prerender = false;\nexport const ALL = ({ request }${p.ts ? ": { request: Request }" : ""}) => auth.handler(request);\n`,
      };
    }
    case "express": {
      const files = findEntry(cwd, pkg, /\bexpress\(\)/);
      const v5 = /^\D*5/.test(String(deps.express ?? ""));
      const route = v5 ? "/api/auth/*splat" : "/api/auth/*";
      if (files.length === 1) {
        const text = readFileSync(join(cwd, files[0]), "utf8");
        if (text.includes("auth.handler")) return {};
        const app = /(\w+)\s*=\s*express\(\)/.exec(text)?.[1] ?? "app";
        const cjs = /\brequire\(/.test(text) && !/^import\s/m.test(text);
        const imports = cjs
          ? [`const { toNodeHandler } = require("kingsauth");`, `const { auth } = require("${imp(files[0])}");`]
          : [`import { toNodeHandler } from "kingsauth";`, `import { auth } from "${imp(files[0])}";`];
        const edited = insertInto(text, imports, /\bexpress\(\)/,
          `${app}.all("${route}", toNodeHandler(auth.handler)); // before body parsers`);
        if (edited) return { edit: { file: files[0], content: edited } };
      }
      return {
        manual: [
          `import { auth } from "${imp(files[0] ?? "server" + p.ext)}"; import { toNodeHandler } from "kingsauth";`,
          `app.all("${route}", toNodeHandler(auth.handler)); // right after creating app, before express.json()`,
        ],
      };
    }
    case "hono": {
      const files = findEntry(cwd, pkg, /new Hono\(/);
      if (files.length === 1) {
        const text = readFileSync(join(cwd, files[0]), "utf8");
        if (text.includes("auth.handler")) return {};
        const app = /(\w+)\s*=\s*new Hono\(/.exec(text)?.[1] ?? "app";
        const edited = insertInto(text, [`import { auth } from "${imp(files[0])}";`], /new Hono\(/,
          `${app}.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));`);
        if (edited) return { edit: { file: files[0], content: edited } };
      }
      return {
        manual: [
          `import { auth } from "${imp(files[0] ?? "index" + p.ext)}";`,
          `app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));`,
        ],
      };
    }
    case "node": {
      const file = `${src}server${p.ext}`;
      if (!existsSync(join(cwd, file))) {
        return {
          file,
          content: `import { createServer } from "node:http";
import { toNodeHandler } from "kingsauth";
import { auth } from "${imp(file)}";

const authHandler = toNodeHandler(auth.handler);
const port = Number(process.env.PORT ?? ${ports.node});

createServer((req, res) => {
  if (req.url?.startsWith("/api/auth/")) return authHandler(req, res);
  res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
}).listen(port, () => console.log(\`Listening on http://localhost:\${port}\`));
`,
        };
      }
      return {
        manual: [
          `import { auth } from "${imp(file)}"; import { toNodeHandler } from "kingsauth"; const authHandler = toNodeHandler(auth.handler);`,
          `if (req.url?.startsWith("/api/auth/")) return authHandler(req, res); // first line of your request handler`,
        ],
      };
    }
    default:
      return {
        manual: [
          `import { auth } from "${imp("index" + p.ext)}";`,
          `Send every GET and POST under /api/auth/* to: (request) => auth.handler(request)  // a web Request in, a Response out`,
        ],
      };
  }
}

function packageManager(cwd: string): string {
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(cwd, "yarn.lock"))) return "yarn";
  if (existsSync(join(cwd, "bun.lockb")) || existsSync(join(cwd, "bun.lock"))) return "bun";
  return "npm";
}

export interface InitOptions {
  framework?: string;
  dbUrl?: string;
  baseUrl?: string;
  install?: boolean;
  kingschatClientId?: string;
  kingschatApiKey?: string;
  /** Chains to prepare wallets for, comma separated: "base-sepolia,ethereum-sepolia". */
  walletChains?: string;
}

export async function initCommand(ctx: Ctx, opts: InitOptions) {
  if (opts.kingschatApiKey && !opts.kingschatClientId) {
    throw new UsageError("--kingschat-api-key needs --kingschat-client-id.");
  }
  const walletChains = (opts.walletChains ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  for (const c of walletChains) {
    const bad = chainKeyFailure(c);
    if (bad) {
      throw new UsageError(`--wallet-chains: ${bad.message}${bad.message.includes("main network") ? ` ${REASON_MAINNET}` : ""} Use one of: ${Object.keys(CHAINS).join(", ")}.`);
    }
  }
  const pkg = readPackageJson(ctx.cwd);
  if (!pkg) throw new UsageError("No package.json here. Run this in your app's folder (or run `npm init -y` first).");

  let framework = (opts.framework ?? detectFramework(pkg)) as Framework;
  if (!frameworks.includes(framework)) {
    throw new UsageError(`--framework must be one of ${frameworks.join(", ")}.`);
  }
  if (!opts.framework && framework === "other") {
    framework = (await ask(ctx, `Framework (${frameworks.join(", ")})`, "other")) as Framework;
    if (!frameworks.includes(framework)) throw new UsageError(`Framework must be one of ${frameworks.join(", ")}.`);
  }

  // A blank Node app becomes an ES module app, so the server we write can use import.
  const src = existsSync(join(ctx.cwd, "src")) ? "src/" : "";
  // `npm init -y` writes main: "index.js" (and newer npm, type: "commonjs")
  // without creating any file, so "blank" means there is no code yet.
  const hasCode = [ctx.cwd, join(ctx.cwd, "src")].some((d) =>
    existsSync(d) && readdirSync(d).some((f) => /\.(c|m)?(j|t)s$/.test(f)));
  const blankNode = framework === "node" && !hasCode && (!pkg.type || pkg.type === "commonjs") &&
    (!pkg.main || !existsSync(join(ctx.cwd, pkg.main)));
  if (blankNode) pkg.type = "module";
  const plan = makePlan(ctx.cwd, pkg, framework);
  const written: string[] = [];
  const skipped: string[] = [];
  const notes: string[] = [];
  const write = (file: string, content: string) => {
    const p = join(ctx.cwd, file);
    if (existsSync(p)) return skipped.push(file);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    written.push(`\u2713 Created ${file}`);
  };

  write(plan.authFile, authFileContent(plan, opts.kingschatClientId ? { apiKey: !!opts.kingschatApiKey } : undefined, walletChains));
  const mount = planMount(ctx.cwd, pkg, plan);
  if (mount.file && mount.content) write(mount.file, mount.content);
  if (mount.edit) {
    writeFileSync(join(ctx.cwd, mount.edit.file), mount.edit.content);
    written.push(`\u2713 Updated ${mount.edit.file}`);
  }
  // The file that makes the framework load the auth file when the server starts.
  const startup = await planStartupFile(ctx.cwd, framework, plan.authFile);
  if (startup?.action === "created" || startup?.action === "updated") {
    mkdirSync(dirname(join(ctx.cwd, startup.file)), { recursive: true });
    writeFileSync(join(ctx.cwd, startup.file), startup.text);
    written.push(`\u2713 ${startup.action === "created" ? "Created" : "Updated"} ${startup.file}`);
  } else if (startup?.action === "manual") {
    notes.push(`! Could not change ${startup.file}. Add: ${startup.paste}`);
  }
  if (blankNode && mount.file && written.includes(`\u2713 Created ${mount.file}`)) {
    // Make the new server runnable with `npm start`.
    const fresh = readPackageJson(ctx.cwd);
    fresh.scripts ??= {};
    if (!fresh.scripts.start) fresh.scripts.start = `node ${mount.file}`;
    fresh.type = "module";
    writeFileSync(join(ctx.cwd, "package.json"), JSON.stringify(fresh, null, 2) + "\n");
    written.push("\u2713 Updated package.json");
  }

  // Dependencies.
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const missing = ["kingsauth", "pg"].filter((d) => !deps[d]);
  let installed = false;
  if (missing.length && opts.install !== false) {
    const pm = packageManager(ctx.cwd);
    if (opts.install || (await confirm(ctx, `Install ${missing.join(" and ")} with ${pm}?`))) {
      const args = [pm === "npm" ? "install" : "add", ...missing];
      const r = spawnSync(pm, args, { cwd: ctx.cwd, encoding: "utf8", shell: process.platform === "win32" });
      if (r.status !== 0) throw new Error(`${pm} ${args.join(" ")} failed:\n${String(r.stderr || r.stdout).trim().split("\n").slice(-8).join("\n")}`);
      installed = true;
      written.push(`\u2713 Installed ${missing.join(", ")}`);
    }
  }

  const baseURL = opts.baseUrl;
  const values: Record<string, string> = { KINGSAUTH_SECRET: newSecret() };
  if (baseURL) values.KINGSAUTH_URL = baseURL;
  values.DATABASE_URL = opts.dbUrl ?? "";
  if (opts.kingschatClientId) values.KINGSCHAT_CLIENT_ID = opts.kingschatClientId;
  if (opts.kingschatApiKey) values.KINGSCHAT_API_KEY = opts.kingschatApiKey;
  if (walletChains.length) {
    values.KINGSAUTH_WALLET_KEY = newSecret();
    for (const c of walletChains) values[envName(c, "RPC_URL")] = "";
  }

  for (const l of written) ctx.out(`  ${l}`);
  for (const f of skipped) ctx.out(`  ! Kept ${f}, it was already there`);
  for (const n of notes) ctx.out(`  ${n}`);
  if (missing.length && !installed) ctx.out(`  ! Install: ${packageManager(ctx.cwd)} ${packageManager(ctx.cwd) === "npm" ? "install" : "add"} ${missing.join(" ")}`);
  if (mount.manual) {
    ctx.out("");
    ctx.out("  Mount KingsAuth at /api/auth/*:");
    for (const l of mount.manual) ctx.out("  " + l);
  }
  if (opts.kingschatClientId) {
    ctx.out("");
    ctx.out("  Register this redirect address in the KingsChat developer portal:");
    ctx.out(`  ${(baseURL ?? `http://localhost:${ports[framework]}`).replace(/\/+$/, "")}/api/auth/callback/kingschat`);
  }
  printEnv(ctx, values);
  if (!envIgnored(ctx.cwd)) {
    ctx.out("");
    ctx.out("  ! Add .env to .gitignore");
  }
  return 0;
}

/** Asks git, which reads only its ignore rules: is a file called .env ignored here? True when this is not a git folder. */
export function envIgnored(cwd: string): boolean {
  const r = spawnSync("git", ["check-ignore", "-q", ".env"], { cwd, stdio: "ignore" });
  return r.status !== 1;
}
