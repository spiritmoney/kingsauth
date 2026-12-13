// `kingsauth init`: adds KingsAuth to an app. Detects the framework from
// package.json, writes the auth file and the /api/auth/* mount, fills in
// the env file and installs what is missing. Never overwrites a file.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, sep } from "node:path";
import { CHAINS, envName } from "./wallet-checks.ts";
import {
  ask, confirm, ignoreEnvFiles, loadEnv, newSecret, readPackageJson, setEnv, UsageError, type Ctx,
} from "./util.ts";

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

/** The commented wallets block: nothing turns on until the developer removes the marks and sets each RPC address. */
export function walletsBlock(p: Plan, chains: string[]): string {
  const env = envAccess(p);
  const lines = [
    "  // Wallets: remove the comment marks, then set each chain's RPC address in your env file.",
    "  // wallets: {",
    `  //   walletKey: ${env.get("KINGSAUTH_WALLET_KEY")}, // seals your server's piece of every wallet key`,
    "  //   chains: {",
    ...chains.map((c) => `  //     "${c}": { rpcUrl: ${env.get(envName(c, "RPC_URL"))} },`),
    "  //   },",
    "  // },",
  ];
  return "\n" + lines.join("\n");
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
  },` : ""}${walletChains.length ? walletsBlock(p, walletChains) : ""}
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
    if (!CHAINS[c]) {
      const main = ["ethereum", "base", "arbitrum", "optimism", "polygon", "bnb"].includes(c) ? ` "${c}" is a main network, and wallets run on test networks only until the audit.` : ` "${c}" is not a supported chain.`;
      throw new UsageError(`--wallet-chains:${main} Use: ${Object.keys(CHAINS).join(", ")}.`);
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
  ctx.out(`Framework: ${framework}${opts.framework ? "" : " (from package.json)"}`);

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
  const write = (file: string, content: string) => {
    const p = join(ctx.cwd, file);
    if (existsSync(p)) return skipped.push(file);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    written.push(file);
  };

  write(plan.authFile, authFileContent(plan, opts.kingschatClientId ? { apiKey: !!opts.kingschatApiKey } : undefined, walletChains));
  const mount = planMount(ctx.cwd, pkg, plan);
  if (mount.file && mount.content) write(mount.file, mount.content);
  if (mount.edit) {
    writeFileSync(join(ctx.cwd, mount.edit.file), mount.edit.content);
    written.push(`${mount.edit.file} (added the /api/auth/* mount)`);
  }
  let madeRunnable = false;
  if (blankNode && mount.file && written.includes(mount.file)) {
    madeRunnable = true;
    // Make the new server runnable with `npm start`.
    const fresh = readPackageJson(ctx.cwd);
    fresh.scripts ??= {};
    if (!fresh.scripts.start) fresh.scripts.start = `node ${mount.file}`;
    fresh.type = "module";
    writeFileSync(join(ctx.cwd, "package.json"), JSON.stringify(fresh, null, 2) + "\n");
  }

  // Env values.
  const env = loadEnv(ctx.cwd);
  const baseURL = opts.baseUrl ?? env.KINGSAUTH_URL ?? (await ask(ctx, "Your app's URL", `http://localhost:${ports[framework]}`));
  const dbUrl = opts.dbUrl ?? env.DATABASE_URL ?? (await ask(ctx, "Postgres URL (leave empty to add later)", ""));
  const envSet: string[] = [];
  if (setEnv(ctx.cwd, "KINGSAUTH_SECRET", newSecret())) envSet.push("KINGSAUTH_SECRET");
  // Kept apart from the secret, never overwritten. It seals your server's piece of each wallet key.
  if (setEnv(ctx.cwd, "KINGSAUTH_WALLET_KEY", newSecret())) envSet.push("KINGSAUTH_WALLET_KEY");
  for (const c of walletChains) if (setEnv(ctx.cwd, envName(c, "RPC_URL"), "")) envSet.push(envName(c, "RPC_URL"));
  if (setEnv(ctx.cwd, "KINGSAUTH_URL", baseURL)) envSet.push("KINGSAUTH_URL");
  if (dbUrl && setEnv(ctx.cwd, "DATABASE_URL", dbUrl)) envSet.push("DATABASE_URL");
  if (opts.kingschatClientId && setEnv(ctx.cwd, "KINGSCHAT_CLIENT_ID", opts.kingschatClientId)) envSet.push("KINGSCHAT_CLIENT_ID");
  if (opts.kingschatApiKey && setEnv(ctx.cwd, "KINGSCHAT_API_KEY", opts.kingschatApiKey)) envSet.push("KINGSCHAT_API_KEY");
  ignoreEnvFiles(ctx.cwd);

  // Dependencies.
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const missing = ["kingsauth", "pg"].filter((d) => !deps[d]);
  let installed = false;
  if (missing.length && opts.install !== false) {
    const pm = packageManager(ctx.cwd);
    if (opts.install || (await confirm(ctx, `Install ${missing.join(" and ")} with ${pm}?`))) {
      const args = [pm === "npm" ? "install" : "add", ...missing];
      ctx.out(`Running ${pm} ${args.join(" ")}`);
      const r = spawnSync(pm, args, { cwd: ctx.cwd, stdio: "inherit", shell: process.platform === "win32" });
      if (r.status !== 0) throw new Error(`${pm} ${args.join(" ")} failed. Run it yourself, then continue.`);
      installed = true;
    }
  }

  ctx.out("");
  for (const f of written) ctx.out(`Wrote   ${f}`);
  if (madeRunnable) ctx.out(`Changed package.json: "type": "module" and a start script (npm start runs ${mount.file})`);
  for (const f of skipped) ctx.out(`Kept    ${f} (already there; not changed)`);
  if (envSet.length) ctx.out(`Set     ${envSet.join(", ")} in your env file`);
  if (installed) ctx.out(`Added   ${missing.join(", ")}`);
  if (mount.manual) {
    ctx.out("");
    ctx.out("Add these two lines to mount KingsAuth at /api/auth/*:");
    for (const l of mount.manual) ctx.out("  " + l);
  }
  ctx.out("");
  if (opts.kingschatClientId) {
    ctx.out(`KingsChat: register this redirect address in the KingsChat developer portal:`);
    ctx.out(`  ${baseURL.replace(/\/+$/, "")}/api/auth/callback/kingschat`);
    ctx.out("");
  }
  ctx.out("Next:");
  if (missing.length && !installed) ctx.out(`  npm install ${missing.join(" ")}`);
  if (!dbUrl) ctx.out("  Add DATABASE_URL=postgres://... to your env file");
  if (walletChains.length) {
    ctx.out(`  Wallets: set ${walletChains.map((c) => envName(c, "RPC_URL")).join(", ")} in your env file (an address from a node provider, one per network),`);
    ctx.out("  then remove the comment marks from the wallets block in " + plan.authFile);
  }
  ctx.out("  Start your app. In development it creates its own tables.");
  ctx.out("  Put `npx kingsauth migrate` in your deploy step: production never changes the database by itself.");
  ctx.out("  npx kingsauth doctor   (the same checks run when your app starts; this one is for CI)");
  return 0;
}
