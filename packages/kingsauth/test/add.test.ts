// `kingsauth add wallets` and the trimmed output of `kingsauth init`: the exact
// text, the code transform on several shapes of auth file, and the rule that no
// command touches an env file.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/main.ts";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "..", "src", "cli", "main.ts");

async function run(cwd: string, args: string[], answers: string[] = []) {
  const lines: string[] = [];
  const code = await main([...args, "--cwd", cwd], {
    out: (l = "") => lines.push(l),
    err: (l = "") => lines.push(l),
    prompt: answers.length ? async () => answers.shift()! : undefined,
  });
  return { code, text: lines.join("\n"), lines };
}

function app(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "kingsauth-add-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
const pkg = (deps: Record<string, string>, extra: object = {}) =>
  JSON.stringify({ name: "app", version: "1.0.0", dependencies: { kingsauth: "*", pg: "*", ...deps }, ...extra });
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");
const nextApp = (extra: Record<string, string> = {}) =>
  app({ "package.json": pkg({ next: "16.0.0", typescript: "5" }), "tsconfig.json": "{}", "app/page.tsx": "", ...extra });
/** Output with the random values hidden, so it can be compared as text. */
const plain = (t: string) => t.replace(/(KINGSAUTH_SECRET|KINGSAUTH_WALLET_KEY)=\S+/g, "$1=<value>");

describe("init output", () => {
  test("lists the files made, then the values to add, and nothing else", async () => {
    const dir = nextApp();
    const r = await run(dir, ["init", "--yes", "--no-install"]);
    assert.equal(plain(r.text), [
      "  ✓ Created lib/auth.ts",
      "  ✓ Created app/api/auth/[...all]/route.ts",
      "  ✓ Created instrumentation.ts",
      "",
      "  Add to your environment:",
      "",
      "  KINGSAUTH_SECRET=<value>",
      "  DATABASE_URL=",
    ].join("\n"));
    assert.match(r.text, /KINGSAUTH_SECRET=[A-Za-z0-9_-]{43}/);
  });

  test("one more line when .env is not ignored by git, none when it is", async () => {
    const dir = nextApp();
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir }).status, 0);
    const r = await run(dir, ["init", "--yes", "--no-install"]);
    assert.equal(r.lines.at(-1), "  ! Add .env to .gitignore");
    assert.equal(existsSync(join(dir, ".gitignore")), false, ".gitignore is not edited");

    const ignored = nextApp({ ".gitignore": ".env\n" });
    spawnSync("git", ["init", "-q"], { cwd: ignored });
    const r2 = await run(ignored, ["init", "--yes", "--no-install"]);
    assert.doesNotMatch(r2.text, /gitignore/);
    assert.equal(read(ignored, ".gitignore"), ".env\n");
  });

  test("--wallet-chains writes the same block as add wallets, and prints the wallet values", async () => {
    const dir = nextApp();
    const r = await run(dir, ["init", "--yes", "--no-install", "--wallet-chains", "base-sepolia"]);
    assert.match(plain(r.text), /KINGSAUTH_SECRET=<value>\n {2}DATABASE_URL=\n {2}KINGSAUTH_WALLET_KEY=<value>\n {2}BASE_SEPOLIA_RPC_URL=$/);
    const second = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(second.text, "  Nothing to change in lib/auth.ts.");
  });
});

describe("add wallets: output", () => {
  test("matches the documented text exactly", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia"], ["y"]);
    assert.equal(plain(r.text), [
      "  Changes to lib/auth.ts:",
      "",
      "  +    wallets: {",
      "  +      walletKey: process.env.KINGSAUTH_WALLET_KEY,",
      "  +      chains: {",
      '  +        "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },',
      "  +      },",
      "  +    },",
      "",
      "  Apply this change? (y/n) y",
      "  ✓ Updated lib/auth.ts",
      "",
      "  Add to your environment:",
      "",
      "  KINGSAUTH_WALLET_KEY=<value>",
      "  BASE_SEPOLIA_RPC_URL=",
    ].join("\n"));
    const key = /KINGSAUTH_WALLET_KEY=(\S+)/.exec(r.text)![1];
    assert.ok(key.length >= 32);
    // The file reads the way the output showed, and the start-up file was already there.
    assert.match(read(dir, "lib/auth.ts"), /^ {2}wallets: \{\n {4}walletKey: process\.env\.KINGSAUTH_WALLET_KEY,\n {4}chains: \{\n {6}"base-sepolia": \{ rpcUrl: process\.env\.BASE_SEPOLIA_RPC_URL \},\n {4}\},\n {2}\},\n\}\);\n$/m);
  });

  test("answering n changes nothing", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    const before = read(dir, "lib/auth.ts");
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia"], ["n"]);
    assert.match(r.text, /Apply this change\? \(y\/n\) n\n {2}Nothing changed\./);
    assert.equal(read(dir, "lib/auth.ts"), before);
  });

  test("the start-up file is made when it is missing, and said so", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    spawnSync("rm", [join(dir, "instrumentation.ts")]);
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.match(plain(r.text), /✓ Updated lib\/auth\.ts\n {2}✓ Created instrumentation\.ts\n\n {2}Add to your environment:/);
    assert.match(read(dir, "instrumentation.ts"), /await import\("\.\/lib\/auth"\)/);
  });

  test("--dry-run shows the change and writes nothing; --yes skips the question", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    const before = read(dir, "lib/auth.ts");
    const dry = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--dry-run"]);
    assert.equal(dry.lines[0], "  Changes to lib/auth.ts:");
    assert.doesNotMatch(dry.text, /Apply|KINGSAUTH_WALLET_KEY=|environment/);
    assert.equal(read(dir, "lib/auth.ts"), before);
    const yes = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.match(yes.text, /Apply this change\? \(y\/n\) y\n {2}✓ Updated/);
    assert.notEqual(read(dir, "lib/auth.ts"), before);
  });

  test("--json is complete, with the new values included", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia,polygon-amoy", "--json"]);
    const j = JSON.parse(r.text);
    assert.equal(j.command, "add wallets");
    assert.equal(j.file, "lib/auth.ts");
    assert.equal(j.applied, true);
    assert.equal(j.changed, true);
    assert.equal(j.env.KINGSAUTH_WALLET_KEY.length, 43);
    assert.deepEqual(Object.keys(j.env), ["KINGSAUTH_WALLET_KEY", "BASE_SEPOLIA_RPC_URL", "POLYGON_AMOY_RPC_URL"]);
    assert.ok(j.diff.some((l: string) => l.includes('"polygon-amoy"')));
    const dry = JSON.parse((await run(dir, ["add", "wallets", "--chains", "bnb-testnet", "--json", "--dry-run"])).text);
    assert.equal(dry.applied, false);
    assert.doesNotMatch(read(dir, "lib/auth.ts"), /bnb/);
  });
});

describe("add wallets: the code transform", () => {
  const handWritten = `// My auth settings.
import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import { resendMailer } from "kingsauth/plugins";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_URL!,
  secret: process.env.KINGSAUTH_SECRET!,
  trustedOrigins: [process.env.KINGSAUTH_URL!],
  database: pgAdapter(pool),
  mailer: resendMailer({ apiKey: process.env.RESEND_API_KEY!, from: "KingsAuth <hello@example.com>" }),
  emailAndPassword: { enabled: true, requireEmailVerification: true },
  kingschat: {
    clientId: process.env.KINGSCHAT_CLIENT_ID!,
  },
});
`;

  test("a hand-written file with email and KingsChat: only the new lines are added", async () => {
    const dir = nextApp({ "lib/auth.ts": handWritten });
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(r.code, 0, r.text);
    const after = read(dir, "lib/auth.ts");
    const added = ['  wallets: {', '    walletKey: process.env.KINGSAUTH_WALLET_KEY,', '    chains: {', '      "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },', '    },', '  },'];
    assert.equal(after, handWritten.replace("  },\n});\n", "  },\n" + added.join("\n") + "\n});\n"));
    assert.ok(existsSync(join(dir, "instrumentation.ts")));
  });

  test("comments, other indentation, single quotes and no trailing comma are kept", async () => {
    const odd = `import { kingsAuth } from 'kingsauth'
import pg from 'pg'

/** Settings. */
export const auth = kingsAuth({
    baseURL: process.env.KINGSAUTH_URL, // where we live
    /* the secret */
    secret: process.env.KINGSAUTH_SECRET,
    trustedOrigins: [process.env.KINGSAUTH_URL],

    database: pgAdapter(new pg.Pool()) // last one, no comma
})
`;
    const dir = nextApp({ "lib/auth.ts": odd });
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(r.code, 0, r.text);
    assert.equal(read(dir, "lib/auth.ts"), odd.replace("database: pgAdapter(new pg.Pool()) // last one, no comma", `database: pgAdapter(new pg.Pool()), // last one, no comma
    wallets: {
        walletKey: process.env.KINGSAUTH_WALLET_KEY,
        chains: {
            'base-sepolia': { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
        },
    },`));
    assert.match(r.text, /\+  {5}wallets: \{/);
  });

  test("Windows line endings stay", async () => {
    const crlf = handWritten.replace(/\n/g, "\r\n");
    const dir = nextApp({ "lib/auth.ts": crlf });
    await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    const after = read(dir, "lib/auth.ts");
    assert.ok(!/[^\r]\n/.test(after), "every line still ends with \\r\\n");
    assert.match(after, /wallets: \{\r\n/);
  });

  test("a file that already has wallets: only missing chains are added, nothing existing changes", async () => {
    const withWallets = handWritten.replace("  kingschat: {", `  wallets: {
    walletKey: process.env.KINGSAUTH_WALLET_KEY, // sealed apart from the secret
    chains: {
      "base-sepolia": {
        rpcUrl: process.env.BASE_SEPOLIA_RPC_URL,
        account: "safe",
        bundlerUrl: process.env.BASE_SEPOLIA_BUNDLER_URL,
      },
    },
  },
  kingschat: {`);
    const dir = nextApp({ "lib/auth.ts": withWallets });
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia,polygon-amoy", "--yes"]);
    assert.equal(r.code, 0, r.text);
    assert.equal(read(dir, "lib/auth.ts"), withWallets.replace("      },\n    },\n  },\n  kingschat", `      },\n      "polygon-amoy": { rpcUrl: process.env.POLYGON_AMOY_RPC_URL },\n    },\n  },\n  kingschat`));
    // The wallet key was already in the file, so no new one is printed: only the new address.
    assert.equal(plain(r.text).split("\n").slice(-4).join("\n"), "\n  Add to your environment:\n\n  POLYGON_AMOY_RPC_URL=");
    assert.doesNotMatch(r.text, /KINGSAUTH_WALLET_KEY=/);
    // Again: nothing to do.
    const again = await run(dir, ["add", "wallets", "--chains", "base-sepolia,polygon-amoy", "--yes"]);
    assert.equal(again.text, "  Nothing to change in lib/auth.ts.");
  });

  test("a wallets block with no key or no chains gets the missing part only", async () => {
    const dir = nextApp({
      "lib/auth.ts": `import { kingsAuth } from "kingsauth";
export const auth = kingsAuth({
  secret: process.env.S,
  wallets: {
    plan: "pro",
  },
});
`,
    });
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(r.code, 0, r.text);
    assert.equal(read(dir, "lib/auth.ts"), `import { kingsAuth } from "kingsauth";
export const auth = kingsAuth({
  secret: process.env.S,
  wallets: {
    plan: "pro",
    walletKey: process.env.KINGSAUTH_WALLET_KEY,
    chains: {
      "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
    },
  },
});
`);
  });

  test("SvelteKit and Astro files read their environment the way the file already does", async () => {
    const svelte = app({
      "package.json": pkg({ "@sveltejs/kit": "2" }),
      "src/lib/server/auth.js": `import { kingsAuth } from "kingsauth";\nimport { env } from "$env/dynamic/private";\nexport const auth = kingsAuth({\n  secret: env.KINGSAUTH_SECRET,\n});\n`,
    });
    await run(svelte, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.match(read(svelte, "src/lib/server/auth.js"), /walletKey: env\.KINGSAUTH_WALLET_KEY,[\s\S]*rpcUrl: env\.BASE_SEPOLIA_RPC_URL/);
    assert.equal(read(svelte, "src/hooks.server.js"), 'import "$lib/server/auth";\n');
    const astro = app({
      "package.json": pkg({ astro: "5" }),
      "src/lib/auth.js": `import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({\n  secret: import.meta.env.KINGSAUTH_SECRET,\n});\n`,
    });
    await run(astro, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.match(read(astro, "src/lib/auth.js"), /rpcUrl: import\.meta\.env\.BASE_SEPOLIA_RPC_URL/);
  });

  test("a file that cannot be read safely is left alone, and the block to paste is printed", async () => {
    const broken = `import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({\n  secret: process.env.S,\n  database: ,\n});\n`;
    const dir = nextApp({ "lib/auth.ts": broken });
    const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(r.code, 1);
    assert.equal(read(dir, "lib/auth.ts"), broken);
    assert.match(plain(r.text), /Could not change lib\/auth\.ts safely: .*\n {2}Add this inside kingsAuth\(\{ \.\.\. \}\), skipping what is already there:\n\n {2}wallets: \{\n {4}walletKey: process\.env\.KINGSAUTH_WALLET_KEY,\n {4}chains: \{\n {6}"base-sepolia": \{ rpcUrl: process\.env\.BASE_SEPOLIA_RPC_URL \},\n {4}\},\n {2}\},\n\n {2}Add to your environment:\n\n {2}KINGSAUTH_WALLET_KEY=<value>\n {2}BASE_SEPOLIA_RPC_URL=$/);
    const j = JSON.parse((await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--json"])).text);
    assert.equal(j.applied, false);
    assert.ok(j.paste.some((l: string) => l.includes("walletKey")));
  });

  test("shapes it cannot place are left alone too", async () => {
    const shapes: Record<string, string> = {
      "settings in a variable": `import { kingsAuth } from "kingsauth";\nconst config = { secret: "x" };\nexport const auth = kingsAuth(config);\n`,
      "all on one line": `import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({ secret: "x", baseURL: "y" });\n`,
      "a spread": `import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({\n  ...shared,\n  secret: "x",\n});\n`,
      "no kingsAuth call": `export const auth = {};\n`,
      "wallets is not an object": `import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({\n  secret: "x",\n  wallets: walletSettings,\n});\n`,
    };
    for (const [name, text] of Object.entries(shapes)) {
      const dir = nextApp({ "lib/auth.ts": text });
      const r = await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
      assert.equal(r.code, 1, name);
      assert.equal(read(dir, "lib/auth.ts"), text, name);
      assert.match(r.text, /Could not change lib\/auth\.ts safely/, name);
    }
  });
});

describe("add wallets: refusals", () => {
  test("main networks, unknown chains, a missing auth file and wrong usage", async () => {
    const dir = nextApp();
    await run(dir, ["init", "--yes", "--no-install"]);
    const before = read(dir, "lib/auth.ts");
    const main = await run(dir, ["add", "wallets", "--chains", "base", "--yes"]);
    assert.equal(main.code, 2);
    assert.match(main.text, /"base" is a main network\. Wallets run on test networks until the audit\./);
    const typo = await run(dir, ["add", "wallets", "--chains", "nowhere", "--yes"]);
    assert.equal(typo.code, 2);
    assert.match(typo.text, /"nowhere" is not a supported chain\. Use one of: ethereum-sepolia/);
    const mixed = await run(dir, ["add", "wallets", "--chains", "base-sepolia,ethereum", "--yes"]);
    assert.equal(mixed.code, 2);
    assert.equal(read(dir, "lib/auth.ts"), before, "nothing is written when any chain is refused");
    assert.equal((await run(dir, ["add", "wallets", "--yes"])).code, 2, "--chains is needed");
    assert.equal((await run(dir, ["add", "--yes"])).code, 2);
    assert.match((await run(dir, ["add", "payments", "--yes"])).text, /Say what to add: kingsauth add wallets/);
    const none = await run(app({ "package.json": pkg({ next: "16.0.0" }) }), ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
    assert.equal(none.code, 2);
    assert.match(none.text, /No auth file found\. Run `npx kingsauth init` first\./);
  });
});

describe("start-up files", () => {
  test("Next.js: an existing register() gets the import inside the Node check, and stays async", async () => {
    const cases: [string, string][] = [
      [`export function register() {\n  console.log("hello");\n}\n`, `export async function register() {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("./lib/auth");\n  }\n  console.log("hello");\n}\n`],
      [`export async function register() {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("./sentry.server");\n  }\n}\n`, `export async function register() {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("./lib/auth");\n    await import("./sentry.server");\n  }\n}\n`],
      [`export const register = () => {\n  start();\n};\n`, `export const register = async () => {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("./lib/auth");\n  }\n  start();\n};\n`],
      [`export async function register() {\n  await import("./lib/auth");\n}\n`, `export async function register() {\n  await import("./lib/auth");\n}\n`],
    ];
    for (const [before, expected] of cases) {
      const dir = nextApp({ "instrumentation.ts": before });
      await run(dir, ["init", "--yes", "--no-install"]);
      await run(dir, ["add", "wallets", "--chains", "base-sepolia", "--yes"]);
      assert.equal(read(dir, "instrumentation.ts"), expected);
    }
  });

  test("SvelteKit, Nuxt and Astro get their own start-up file; Express and plain Node need none", async () => {
    const files: [Record<string, string>, string, RegExp][] = [
      [{ "@sveltejs/kit": "2" }, "src/hooks.server.js", /^import "\$lib\/server\/auth";\n$/],
      [{ nuxt: "3" }, "server/plugins/kingsauth.js", /defineNitroPlugin[\s\S]*await import\("\.\.\/utils\/auth"\)[\s\S]*console\.error/],
      [{ astro: "5" }, "src/middleware.js", /import "\.\/lib\/auth";[\s\S]*onRequest/],
    ];
    for (const [deps, file, pattern] of files) {
      const dir = app({ "package.json": pkg(deps, { type: "module" }), "src/.keep": "" });
      const r = await run(dir, ["init", "--yes", "--no-install"]);
      assert.match(r.text, new RegExp(`Created ${file.replace(/[.[\]]/g, "\\$&")}`));
      assert.match(read(dir, file), pattern);
    }
    // An existing hooks file keeps its content; the import goes after its last import.
    const dir = app({ "package.json": pkg({ "@sveltejs/kit": "2" }, { type: "module" }), "src/hooks.server.js": `import { sequence } from "@sveltejs/kit/hooks";\n\nexport const handle = sequence();\n` });
    await run(dir, ["init", "--yes", "--no-install"]);
    assert.equal(read(dir, "src/hooks.server.js"), `import { sequence } from "@sveltejs/kit/hooks";\nimport "$lib/server/auth";\n\nexport const handle = sequence();\n`);
    const express = app({ "package.json": pkg({ express: "5.1.0" }, { type: "module" }), "server.js": `import express from "express";\nconst app = express();\n` });
    const r = await run(express, ["init", "--yes", "--no-install"]);
    assert.doesNotMatch(r.text, /instrumentation|hooks|middleware|plugins/);
  });
});

describe("env files", () => {
  test("no command creates, reads or writes a file named .env*", () => {
    const dir = app({
      "package.json": pkg({ next: "16.0.0", typescript: "5" }),
      "tsconfig.json": "{}",
      ".env": "KINGSAUTH_SECRET=planted\nDATABASE_URL=postgres://x@localhost/none\n",
      ".env.local": "OTHER=1\n",
      "app/page.tsx": "",
    });
    const log = join(dir, "..", `touched-${Date.now()}.log`);
    writeFileSync(log, "");
    const preload = join(here, "helpers", "no-env-files.mjs");
    const commands = [
      ["init", "--yes", "--no-install", "--wallet-chains", "base-sepolia"],
      ["add", "wallets", "--chains", "polygon-amoy", "--yes"],
      ["add", "wallets", "--chains", "bnb-testnet", "--json", "--dry-run"],
      ["add", "email", "--provider", "resend", "--with", "codes,links", "--yes"],
      ["add", "email", "--provider", "smtp", "--json", "--dry-run"],
      ["add", "passkeys", "--domain", "localhost", "--yes"],
      ["add", "two-step", "--yes"],
      ["secret"],
      ["migrate", "--print"],
      ["migrate", "--dry-run"],
      ["generate"],
      ["doctor", "--offline"],
      ["rotate-wallet-key"],
    ];
    for (const args of commands) {
      spawnSync(process.execPath, ["--import", preload, cli, ...args, "--cwd", dir], {
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NO_ENV_LOG: log },
        encoding: "utf8",
      });
    }
    assert.equal(readFileSync(log, "utf8"), "", "no command touched an env file");
    assert.equal(read(dir, ".env"), "KINGSAUTH_SECRET=planted\nDATABASE_URL=postgres://x@localhost/none\n");
    assert.equal(read(dir, ".env.local"), "OTHER=1\n");
  });

  test("the guard itself sees a read of .env", () => {
    const dir = app({ ".env": "A=1\n" });
    const log = join(dir, "log");
    writeFileSync(log, "");
    spawnSync(process.execPath, ["--import", join(here, "helpers", "no-env-files.mjs"), "-e", `import("node:fs").then((fs) => fs.readFileSync(${JSON.stringify(join(dir, ".env"))}))`], { env: { PATH: process.env.PATH ?? "", NO_ENV_LOG: log } });
    assert.match(readFileSync(log, "utf8"), /readFileSync .*\.env/);
  });
});
