import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { main } from "../src/cli/main.ts";
import { detectFramework } from "../src/cli/init.ts";
import { generateSchema } from "../src/cli/generate.ts";
import { parseEnv } from "../src/cli/util.ts";
import { listMigrations } from "../src/migrate.ts";
import { schema } from "../src/schema.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function run(cwd: string, ...args: string[]) {
  const lines: string[] = [];
  const code = await main([...args, "--cwd", cwd], { out: (l = "") => lines.push(l), err: (l = "") => lines.push(l) });
  return { code, text: lines.join("\n") };
}

function app(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "kingsauth-cli-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

const pkg = (deps: Record<string, string> = {}, extra: object = {}) =>
  JSON.stringify({ name: "app", version: "1.0.0", dependencies: { kingsauth: "*", pg: "*", ...deps }, ...extra });
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");

describe("secret", () => {
  test("prints 32 random bytes", async () => {
    const dir = app({});
    const a = await run(dir, "secret");
    const b = await run(dir, "secret");
    assert.equal(a.code, 0);
    assert.match(a.text, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a.text, b.text);
  });

  test("--write adds it once and never replaces it", async () => {
    const dir = app({ ".env": "OTHER=1" });
    await run(dir, "secret", "--write");
    const first = parseEnv(read(dir, ".env")).KINGSAUTH_SECRET;
    assert.equal(first.length, 43);
    assert.match((await run(dir, "secret", "--write")).text, /already set/);
    assert.equal(parseEnv(read(dir, ".env")).KINGSAUTH_SECRET, first);
    assert.equal(parseEnv(read(dir, ".env")).OTHER, "1");
  });
});

describe("rotate-wallet-key", () => {
  test("runs the rotation through the auth file and reports it", async () => {
    const index = join(root, "src", "index.ts");
    const dir = app({
      "package.json": pkg(),
      "auth.mjs": `import { kingsAuth, memoryAdapter } from ${JSON.stringify(index)};
export const auth = kingsAuth({ baseURL: "http://localhost:3000", secret: "s".repeat(32), trustedOrigins: ["http://localhost:3000"],
  database: memoryAdapter(), maintenance: false,
  wallets: { chains: { "base-sepolia": { rpcUrl: "https://rpc.example.com" } }, walletKey: "n".repeat(40), walletKeyPrevious: "o".repeat(40) } });
`,
    });
    const r = await run(dir, "rotate-wallet-key", "--json");
    assert.equal(r.code, 0, r.text);
    assert.deepEqual(JSON.parse(r.text.split("\n").pop()!), { wallets: 0, sessions: 0, resealed: 0, current: 0, failed: 0 });
    const none = await run(app({ "package.json": pkg() }), "rotate-wallet-key");
    assert.equal(none.code, 2);
  });
});

describe("init", () => {
  test("detects frameworks from package.json", () => {
    assert.equal(detectFramework({ dependencies: { next: "15" } }), "next");
    assert.equal(detectFramework({ devDependencies: { "@sveltejs/kit": "2" } }), "sveltekit");
    assert.equal(detectFramework({ dependencies: { nuxt: "3" } }), "nuxt");
    assert.equal(detectFramework({ dependencies: { astro: "5" } }), "astro");
    assert.equal(detectFramework({ dependencies: { hono: "4" } }), "hono");
    assert.equal(detectFramework({ dependencies: { express: "5" } }), "express");
    assert.equal(detectFramework({ dependencies: { koa: "2" } }), "other");
  });

  test("Next.js: auth file, route handler, env, gitignore", async () => {
    const dir = app({ "package.json": pkg({ next: "15.0.0", typescript: "5" }), "tsconfig.json": "{}", "src/app/page.tsx": "" });
    const r = await run(dir, "init", "--yes", "--db-url", "postgres://u:p@localhost/db");
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /Framework: next \(from package\.json\)/);
    assert.match(read(dir, "src/lib/auth.ts"), /process\.env\.KINGSAUTH_SECRET!/);
    const route = read(dir, "src/app/api/auth/[...all]/route.ts");
    assert.match(route, /from "\.\.\/\.\.\/\.\.\/\.\.\/lib\/auth"/);
    assert.match(route, /export const POST = \(request: Request\) => auth\.handler\(request\)/);
    const env = parseEnv(read(dir, ".env"));
    assert.equal(env.KINGSAUTH_SECRET.length, 43);
    assert.equal(env.KINGSAUTH_URL, "http://localhost:3000");
    assert.equal(env.DATABASE_URL, "postgres://u:p@localhost/db");
    assert.match(read(dir, ".gitignore"), /^\.env$/m);

    // A second run keeps everything as it is.
    writeFileSync(join(dir, "src/lib/auth.ts"), "// mine");
    const again = await run(dir, "init", "--yes");
    assert.match(again.text, /Kept {4}src\/lib\/auth\.ts/);
    assert.equal(read(dir, "src/lib/auth.ts"), "// mine");
    assert.equal(parseEnv(read(dir, ".env")).KINGSAUTH_SECRET, env.KINGSAUTH_SECRET);
  });

  test("wallets: a wallet key apart from the secret, an RPC variable per chain, a commented block, never overwritten", async () => {
    const dir = app({ "package.json": pkg({ next: "15.0.0", typescript: "5" }), "tsconfig.json": "{}", "src/app/page.tsx": "" });
    const r = await run(dir, "init", "--yes", "--wallet-chains", "base-sepolia,ethereum-sepolia");
    assert.equal(r.code, 0, r.text);
    const env = parseEnv(read(dir, ".env"));
    assert.ok(env.KINGSAUTH_WALLET_KEY.length >= 32);
    assert.notEqual(env.KINGSAUTH_WALLET_KEY, env.KINGSAUTH_SECRET);
    assert.ok("BASE_SEPOLIA_RPC_URL" in env && "ETHEREUM_SEPOLIA_RPC_URL" in env, "a placeholder per chain");
    assert.equal(env.BASE_SEPOLIA_RPC_URL, "", "no address is invented");
    const auth = read(dir, "src/lib/auth.ts");
    assert.match(auth, /\/\/ wallets: \{/);
    assert.match(auth, /\/\/\s+walletKey: process\.env\.KINGSAUTH_WALLET_KEY,/);
    assert.match(auth, /\/\/\s+"base-sepolia": \{ rpcUrl: process\.env\.BASE_SEPOLIA_RPC_URL \},/);
    assert.doesNotMatch(auth, /https?:\/\/[a-z.]*(rpc|node)/i, "no built-in address");
    assert.match(read(dir, ".gitignore"), /^\.env$/m);
    assert.match(r.text, /BASE_SEPOLIA_RPC_URL, ETHEREUM_SEPOLIA_RPC_URL/);
    // Run again: nothing is overwritten.
    const again = await run(dir, "init", "--yes", "--wallet-chains", "base-sepolia");
    assert.equal(parseEnv(read(dir, ".env")).KINGSAUTH_WALLET_KEY, env.KINGSAUTH_WALLET_KEY);
    assert.equal(again.code, 0);
    // A main network or a typo is refused with the list.
    const bad = await run(dir, "init", "--yes", "--wallet-chains", "base");
    assert.equal(bad.code, 2);
    assert.match(bad.text, /main network[\s\S]*base-sepolia/);
    const typo = await run(dir, "init", "--yes", "--wallet-chains", "nowhere");
    assert.equal(typo.code, 2);
    assert.match(typo.text, /not a supported chain/);
  });

  test("KingsChat flags: auth file block, env values, redirect address", async () => {
    const dir = app({ "package.json": pkg({ next: "15.0.0" }), "src/app/page.js": "" });
    const r = await run(dir, "init", "--yes", "--base-url", "https://app.example.com",
      "--kingschat-client-id", "kc-client", "--kingschat-api-key", "kc-key");
    assert.equal(r.code, 0, r.text);
    const auth = read(dir, "src/lib/auth.js");
    assert.match(auth, /kingschat: \{\n\s+clientId: process\.env\.KINGSCHAT_CLIENT_ID,\n\s+apiKey: process\.env\.KINGSCHAT_API_KEY,/);
    assert.doesNotMatch(auth, /kc-key|kc-client/);
    const env = parseEnv(read(dir, ".env"));
    assert.equal(env.KINGSCHAT_CLIENT_ID, "kc-client");
    assert.equal(env.KINGSCHAT_API_KEY, "kc-key");
    assert.match(r.text, /https:\/\/app\.example\.com\/api\/auth\/callback\/kingschat/);

    // An existing value is never changed.
    await run(dir, "init", "--yes", "--kingschat-client-id", "other");
    assert.equal(parseEnv(read(dir, ".env")).KINGSCHAT_CLIENT_ID, "kc-client");

    // Without the flags, nothing about KingsChat is written.
    const plain = app({ "package.json": pkg({ next: "15.0.0" }), "src/app/page.js": "" });
    await run(plain, "init", "--yes");
    assert.doesNotMatch(read(plain, "src/lib/auth.js"), /kingschat/i);
    assert.equal(parseEnv(read(plain, ".env")).KINGSCHAT_CLIENT_ID, undefined);

    const bad = await run(app({ "package.json": pkg() }), "init", "--yes", "--kingschat-api-key", "k");
    assert.equal(bad.code, 2);
    assert.match(bad.text, /needs --kingschat-client-id/);
  });

  test("SvelteKit, Nuxt and Astro get their own route files", async () => {
    const cases: [Record<string, string>, string, RegExp][] = [
      [{ "@sveltejs/kit": "2" }, "src/routes/api/auth/[...all]/+server.js", /\$lib\/server\/auth/],
      [{ nuxt: "3" }, "server/api/auth/[...all].js", /toWebRequest\(event\)/],
      [{ astro: "5" }, "src/pages/api/auth/[...all].js", /export const ALL/],
    ];
    for (const [deps, route, pattern] of cases) {
      const dir = app({ "package.json": pkg(deps, { type: "module" }), "src/.keep": "" });
      const r = await run(dir, "init", "--yes");
      assert.equal(r.code, 0, r.text);
      assert.match(read(dir, route), pattern);
    }
    const sk = app({ "package.json": pkg({ "@sveltejs/kit": "2" }, { type: "module" }) });
    await run(sk, "init", "--yes");
    assert.match(read(sk, "src/lib/server/auth.js"), /\$env\/dynamic\/private/);
  });

  test("Express: mounts before the body parser in the existing server file", async () => {
    const server = [
      `const express = require("express");`,
      ``,
      `const app = express();`,
      `app.use(express.json());`,
      `app.listen(3000);`,
    ].join("\n");
    const dir = app({ "package.json": pkg({ express: "^4.21.0" }, { main: "server.js" }), "server.js": server });
    const r = await run(dir, "init", "--yes");
    assert.equal(r.code, 0, r.text);
    const lines = read(dir, "server.js").split("\n");
    const mount = lines.findIndex((l) => l.includes(`app.all("/api/auth/*", toNodeHandler(auth.handler))`));
    assert.ok(mount > lines.findIndex((l) => l.includes("express()")));
    assert.ok(mount < lines.findIndex((l) => l.includes("express.json")));
    assert.ok(lines.includes(`const { auth } = require("./auth.mjs");`));
    assert.ok(existsSync(join(dir, "auth.mjs")));
    for (const f of ["server.js", "auth.mjs"]) {
      assert.equal(spawnSync(process.execPath, ["--check", join(dir, f)]).status, 0, `${f} parses`);
    }
    // Running init again does not mount twice.
    await run(dir, "init", "--yes");
    assert.equal(read(dir, "server.js").split("auth.handler").length, 2);
  });

  test("Express 5 and Hono in TypeScript", async () => {
    const ex = app({
      "package.json": pkg({ express: "^5.1.0", typescript: "5" }, { type: "module", scripts: { dev: "node src/index.ts" } }),
      "src/index.ts": `import express from "express";\nconst app = express();\napp.listen(3000);\n`,
    });
    await run(ex, "init", "--yes");
    assert.match(read(ex, "src/index.ts"), /app\.all\("\/api\/auth\/\*splat", toNodeHandler\(auth\.handler\)\)/);
    assert.match(read(ex, "src/index.ts"), /import \{ auth \} from "\.\/auth\.ts";/);

    const hono = app({
      "package.json": pkg({ hono: "4", tsx: "4" }, { type: "module" }),
      "tsconfig.json": "{}",
      "src/index.ts": `import { Hono } from "hono";\n\nconst api = new Hono();\nexport default api;\n`,
    });
    await run(hono, "init", "--yes");
    const text = read(hono, "src/index.ts");
    assert.match(text, /api\.on\(\["GET", "POST"\], "\/api\/auth\/\*", \(c\) => auth\.handler\(c\.req\.raw\)\);/);
    assert.match(text, /import \{ auth \} from "\.\/auth\.js";/, "tsx resolves .js to .ts");
  });

  test("a blank Node app gets a runnable server", async () => {
    const dir = app({ "package.json": JSON.stringify({ name: "blank", version: "1.0.0" }) });
    const r = await run(dir, "init", "--yes", "--framework", "node", "--no-install");
    assert.equal(r.code, 0, r.text);
    const p = JSON.parse(read(dir, "package.json"));
    assert.equal(p.type, "module");
    assert.equal(p.scripts.start, "node server.js");
    assert.equal(spawnSync(process.execPath, ["--check", join(dir, "server.js")]).status, 0);
    assert.match(r.text, /npm install kingsauth pg/);
  });

  test("an app fresh from npm init -y counts as blank", async () => {
    // What `npm init -y` writes: a main file that does not exist yet.
    const fresh = { name: "fresh", version: "1.0.0", main: "index.js", type: "commonjs", scripts: { test: "exit 1" } };
    const dir = app({ "package.json": JSON.stringify(fresh) });
    const r = await run(dir, "init", "--yes", "--framework", "node", "--no-install");
    assert.equal(r.code, 0, r.text);
    const p = JSON.parse(read(dir, "package.json"));
    assert.equal(p.type, "module");
    assert.equal(p.scripts.start, "node server.js");
    assert.equal(spawnSync(process.execPath, ["--check", join(dir, "auth.js")]).status, 0);

    // An app with code of its own is left as it is.
    const own = app({ "package.json": JSON.stringify(fresh), "index.js": "require('http')" });
    const r2 = await run(own, "init", "--yes", "--framework", "node", "--no-install");
    assert.equal(r2.code, 0, r2.text);
    assert.equal(JSON.parse(read(own, "package.json")).type, "commonjs");
    assert.equal(JSON.parse(read(own, "package.json")).scripts.start, undefined);
  });

  test("unknown frameworks get the two lines to add by hand", async () => {
    const dir = app({ "package.json": pkg({ koa: "2" }) });
    const r = await run(dir, "init", "--yes");
    assert.equal(r.code, 0);
    assert.match(r.text, /Add these two lines/);
    assert.match(r.text, /auth\.handler\(request\)/);
  });

  test("wrong usage exits 2", async () => {
    assert.equal((await run(app({}), "init", "--yes")).code, 2, "no package.json");
    assert.equal((await run(app({ "package.json": pkg() }), "init", "--framework", "rails")).code, 2);
    assert.equal((await run(app({}), "generate", "--orm", "sequelize")).code, 2);
    assert.equal((await main(["init", "--no-such-flag"], { out: () => {}, err: () => {} })), 2);
  });
});

describe("migrate", { skip: skipWithoutPostgres }, () => {
  test("applies once, then reports up to date", async () => {
    const db = await freshDatabase(false);
    const dir = app({ ".env": `DATABASE_URL=${db.url}` });
    try {
      assert.match((await run(dir, "migrate", "--dry-run")).text, /Would apply 0001_init/);
      const first = await run(dir, "migrate");
      assert.equal(first.code, 0, first.text);
      assert.match(first.text, /Applied 0001_init/);
      assert.match((await run(dir, "migrate")).text, /Already up to date/);
    } finally {
      await db.drop();
    }
  });

  test("needs a database URL", async () => {
    const r = await run(app({}), "migrate");
    assert.equal(r.code, 2);
    assert.match(r.text, /--db-url/);
  });

  test("--print shows the SQL without a database", async () => {
    const r = await run(app({}), "migrate", "--print");
    assert.match(r.text, /CREATE TABLE "session"/);
  });
});

describe("doctor", { skip: skipWithoutPostgres }, () => {
  const secret = "Zk3pQ9vX2mL7wR4tY8bN1cH6jF0dS5aG-_xE";
  const oauthSecret = "acme-client-secret-0123456789";
  const authFile = (origins: string[]) =>
    `import { kingsAuth, memoryAdapter } from ${JSON.stringify(join(root, "src/index.ts"))};
export const auth = kingsAuth({ baseURL: process.env.KINGSAUTH_URL, secret: process.env.KINGSAUTH_SECRET,
  trustedOrigins: ${JSON.stringify(origins)}, database: memoryAdapter(),
  oauthProviders: [{ id: "acme", clientId: "client-1", clientSecret: ${JSON.stringify(oauthSecret)},
    authorizationURL: "https://acme.example/authorize", tokenURL: "https://acme.example/token", userInfoURL: "https://acme.example/userinfo" }] });\n`;

  test("passes on a good setup and fails on each problem", async () => {
    const db = await freshDatabase();
    try {
      const good = { ".env": `KINGSAUTH_SECRET=${secret}\nKINGSAUTH_URL=http://localhost:3000\nDATABASE_URL=${db.url}\n`, "auth.mjs": authFile(["http://localhost:3000"]) };
      const ok = await run(app(good), "doctor");
      assert.equal(ok.code, 0, ok.text);
      assert.match(ok.text, /PASS  trustedOrigins/);

      const json = JSON.parse((await run(app(good), "doctor", "--json")).text);
      assert.equal(json.ok, true);
      assert.deepEqual(json.checks.map((c: any) => c.name), ["secret", "database", "migrations", "config", "trustedOrigins", "client bundles"]);

      const fails: [string, Record<string, string>, RegExp][] = [
        ["short secret", { ".env": good[".env"].replace(secret, "short") }, /FAIL  secret/],
        ["no database", { ".env": good[".env"].replace(db.url, "postgres://nobody@127.0.0.1:1/none") }, /FAIL  database/],
        ["wildcard origin", { "auth.mjs": authFile(["https://*.example.com"]) }, /FAIL  trustedOrigins/],
        ["secret in a client bundle", { ".next/static/chunks/main.js": `var s="${secret}";` }, /FAIL  client bundles: .*main\.js/],
        ["public env name", { ".env.local": `NEXT_PUBLIC_KINGSAUTH_SECRET=${secret}` }, /FAIL  client bundles: .*NEXT_PUBLIC_KINGSAUTH_SECRET/],
        ["OAuth client secret in a client bundle", { "dist/assets/index.js": `const c="${oauthSecret}";` }, /FAIL  client bundles: the OAuth client secret for "acme" can reach browsers: dist[\/\\]assets[\/\\]index\.js/],
        ["public OAuth client secret env name", { ".env.local": "VITE_GOOGLE_CLIENT_SECRET=gcs-0123456789" }, /FAIL  client bundles: VITE_GOOGLE_CLIENT_SECRET/],
        ["wallet key in a client bundle", { ".env": good[".env"] + "KINGSAUTH_WALLET_KEY=wk-0123456789abcdef0123456789abcdef\n", "dist/assets/app.js": "k='wk-0123456789abcdef0123456789abcdef'" }, /FAIL  client bundles: KINGSAUTH_WALLET_KEY can reach browsers[\s\S]*server-only env var/],
        ["public wallet key env name", { ".env.local": "NEXT_PUBLIC_KINGSAUTH_WALLET_KEY=wk-0123456789abcdef0123456789abcdef" }, /FAIL  client bundles: NEXT_PUBLIC_KINGSAUTH_WALLET_KEY|FAIL  client bundles: KINGSAUTH_WALLET_KEY/],
        ["env client secret in a client bundle", { ".env": good[".env"] + "GITHUB_CLIENT_SECRET=ghs-0123456789abc\n", "build/static/js/main.js": "x='ghs-0123456789abc'" }, /FAIL  client bundles: GITHUB_CLIENT_SECRET can reach browsers/],
      ];
      for (const [name, change, pattern] of fails) {
        const r = await run(app({ ...good, ...change }), "doctor");
        assert.equal(r.code, 1, `${name}: ${r.text}`);
        assert.match(r.text, pattern, name);
      }

      // A warning passes unless --strict.
      const warn = { ...good, "auth.mjs": authFile(["http://localhost:4000"]) };
      assert.equal((await run(app(warn), "doctor")).code, 0);
      assert.equal((await run(app(warn), "doctor", "--strict")).code, 1);
    } finally {
      await db.drop();
    }
  });

  test("checks KingsChat: client ID set, callback address https or localhost", async () => {
    const db = await freshDatabase();
    try {
      const file = (base: string, clientId: string, apiKey = "") =>
        `import { kingsAuth, memoryAdapter } from ${JSON.stringify(join(root, "src/index.ts"))};
export const auth = kingsAuth({ baseURL: ${JSON.stringify(base)}, secret: process.env.KINGSAUTH_SECRET,
  trustedOrigins: [${JSON.stringify(base)}], database: memoryAdapter(),
  kingschat: { clientId: ${JSON.stringify(clientId)}${apiKey ? `, apiKey: ${JSON.stringify(apiKey)}` : ""} } });\n`;
      const env = `KINGSAUTH_SECRET=${secret}\nDATABASE_URL=${db.url}\n`;
      const good = await run(app({ ".env": env, "auth.mjs": file("https://app.example.com", "kc-1") }), "doctor");
      assert.equal(good.code, 0, good.text);
      assert.match(good.text, /PASS  kingschat: Client ID is set/);
      assert.match(good.text, /PASS  kingschat callback: Register https:\/\/app\.example\.com\/api\/auth\/callback\/kingschat/);
      assert.equal((await run(app({ ".env": env, "auth.mjs": file("http://localhost:3000", "kc-1") }), "doctor")).code, 0);

      const http = await run(app({ ".env": env, "auth.mjs": file("http://app.example.com", "kc-1") }), "doctor");
      assert.equal(http.code, 1);
      assert.match(http.text, /FAIL  kingschat callback: .*not https/);

      // An API key in a client bundle is caught.
      const leak = await run(app({ ".env": env, "auth.mjs": file("https://app.example.com", "kc-1", "kc-api-key-0123456789"),
        "dist/assets/app.js": "k='kc-api-key-0123456789'" }), "doctor");
      assert.equal(leak.code, 1);
      assert.match(leak.text, /FAIL  client bundles: the KingsChat API key can reach browsers/);

      // Nothing about KingsChat is reported when it is off.
      const off = await run(app({ ".env": env, "auth.mjs": authFile(["http://localhost:3000"]) }), "doctor");
      assert.doesNotMatch(off.text, /kingschat/i);
    } finally {
      await db.drop();
    }
  });

  test("reports unapplied migrations", async () => {
    const db = await freshDatabase(false);
    try {
      const r = await run(app({ ".env": `KINGSAUTH_SECRET=${secret}\nDATABASE_URL=${db.url}\nKINGSAUTH_URL=http://localhost:3000\n` }), "doctor");
      assert.equal(r.code, 1);
      assert.match(r.text, new RegExp(`FAIL  migrations: ${listMigrations().length} migration\\(s\\) not applied`));
      assert.match(r.text, /WARN  config: No auth file found/);
    } finally {
      await db.drop();
    }
  });
});

describe("generate", { skip: skipWithoutPostgres }, () => {
  test("Prisma and TypeORM schemas match the migrated database exactly", async () => {
    const db = await freshDatabase();
    const dir = app({});
    try {
      writeFileSync(join(dir, "schema.prisma"), `datasource db {\n  provider = "postgresql"\n}\n\n${generateSchema("prisma")}`);
      writeFileSync(join(dir, "prisma.config.ts"), `export default { schema: "schema.prisma", datasource: { url: ${JSON.stringify(db.url)} } };\n`);
      const diff = execFileSync(join(root, "../../node_modules/.bin/prisma"), ["migrate", "diff", "--from-config-datasource", "--to-schema", "schema.prisma", "--script"], { cwd: dir, encoding: "utf8" });
      assert.equal(diff.replace(/^--.*$/gm, "").trim(), "", `Prisma wants changes:\n${diff}`);

      // TypeORM: load the generated EntitySchema and ask what it would change.
      const file = join(root, "test", `.generated-typeorm-${process.pid}.ts`);
      writeFileSync(file, generateSchema("typeorm"));
      try {
        const { kingsAuthEntities } = await import(file);
        const { DataSource } = await import("typeorm");
        const ds = new DataSource({ type: "postgres", url: db.url, entities: kingsAuthEntities });
        await ds.initialize();
        const log = await ds.driver.createSchemaBuilder().log();
        await ds.destroy();
        assert.deepEqual(log.upQueries.map((q) => q.query), []);
      } finally {
        execFileSync("rm", ["-f", file]);
      }
    } finally {
      await db.drop();
    }
  });

  test("Drizzle schema loads and names every table", async () => {
    const file = join(root, "test", `.generated-drizzle-${process.pid}.ts`);
    writeFileSync(file, generateSchema("drizzle"));
    try {
      const mod = await import(file);
      const { getTableName } = await import("drizzle-orm");
      const names = Object.values(mod).map((t: any) => getTableName(t)).sort();
      assert.deepEqual(names, [...Object.values(schema).map((m) => m.table), "kingsauth_migrations"].sort());
    } finally {
      execFileSync("rm", ["-f", file]);
    }
  });
});
