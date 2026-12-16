// `kingsauth add email | passkeys | two-step`: the exact text, the code
// transform on a file with KingsChat and wallets, odd formatting, files that
// cannot be read, and the old keys.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli/main.ts";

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
  const dir = mkdtempSync(join(tmpdir(), "kingsauth-addsi-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
const pkg = JSON.stringify({ name: "app", version: "1.0.0", dependencies: { kingsauth: "*", pg: "*", next: "16.0.0", typescript: "5" } });
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");
const nextApp = (extra: Record<string, string> = {}) => app({ "package.json": pkg, "tsconfig.json": "{}", "app/page.tsx": "", ...extra });
const inited = async () => {
  const dir = nextApp();
  await run(dir, ["init", "--yes", "--no-install"]);
  return dir;
};

describe("add email, passkeys and two-step: output", () => {
  test("add email --provider resend prints exactly the documented text", async () => {
    const dir = await inited();
    const r = await run(dir, ["add", "email", "--provider", "resend"], ["y"]);
    assert.equal(r.text, [
      "  Changes to lib/auth.ts:",
      "",
      '  +  import { resend } from "kingsauth/plugins";',
      "  +    email: {",
      "  +      provider: resend({ apiKey: process.env.RESEND_API_KEY }),",
      "  +      from: process.env.MAIL_FROM,",
      "  +    },",
      "",
      "  Apply this change? (y/n) y",
      "  ✓ Updated lib/auth.ts",
      "",
      "  Add to your environment:",
      "",
      "  RESEND_API_KEY=",
      "  MAIL_FROM=",
    ].join("\n"));
    const after = read(dir, "lib/auth.ts");
    assert.match(after, /^import \{ resend \} from "kingsauth\/plugins";$/m);
    assert.match(after, /^ {2}email: \{\n {4}provider: resend\(\{ apiKey: process\.env\.RESEND_API_KEY \}\),\n {4}from: process\.env\.MAIL_FROM,\n {2}\},\n\}\);\n$/m);
  });

  test("smtp prints SMTP_URL and MAIL_FROM; console prints no environment block", async () => {
    const smtp = await run(await inited(), ["add", "email", "--provider", "smtp", "--yes"]);
    assert.match(smtp.text, /provider: smtp\(\{ url: process\.env\.SMTP_URL \}\),/);
    assert.match(smtp.text, /Add to your environment:\n\n {2}SMTP_URL=\n {2}MAIL_FROM=$/);
    const dev = await run(await inited(), ["add", "email", "--provider", "console", "--yes"]);
    assert.match(dev.text, /import \{ consoleMailer \} from "kingsauth\/plugins";/);
    assert.match(dev.text, /provider: consoleMailer\(\),/);
    assert.doesNotMatch(dev.text, /environment|MAIL_FROM|from:/);
  });

  test("add passkeys and add two-step print no environment block", async () => {
    const dir = await inited();
    const p = await run(dir, ["add", "passkeys", "--domain", "example.com"], ["y"]);
    assert.equal(p.text, [
      "  Changes to lib/auth.ts:",
      "",
      "  +    passkeys: {",
      '  +      domain: "example.com",',
      "  +    },",
      "",
      "  Apply this change? (y/n) y",
      "  ✓ Updated lib/auth.ts",
    ].join("\n"));
    const t = await run(dir, ["add", "two-step"], ["y"]);
    assert.equal(t.text, [
      "  Changes to lib/auth.ts:",
      "",
      "  +    twoStep: {},",
      "",
      "  Apply this change? (y/n) y",
      "  ✓ Updated lib/auth.ts",
    ].join("\n"));
    assert.match(read(dir, "lib/auth.ts"), /passkeys: \{\n {4}domain: "example\.com",\n {2}\},\n {2}twoStep: \{\},\n\}\);/);
  });

  test("--with adds codes, links and verification; a second run changes nothing", async () => {
    const dir = await inited();
    await run(dir, ["add", "email", "--provider", "resend", "--with", "codes,links,verify", "--yes"]);
    assert.match(read(dir, "lib/auth.ts"), /from: process\.env\.MAIL_FROM,\n {4}codes: true,\n {4}links: true,\n {4}verifyOnSignUp: true,\n {2}\},/);
    const again = await run(dir, ["add", "email", "--provider", "resend", "--with", "codes,links,verify", "--yes"]);
    assert.equal(again.text, "  Nothing to change in lib/auth.ts.");
    // Adding to an email block that exists adds only what is missing, and no new provider values.
    const more = await run(await (async () => { const d = await inited(); await run(d, ["add", "email", "--provider", "resend", "--yes"]); return d; })(), ["add", "email", "--provider", "resend", "--with", "codes", "--yes"]);
    assert.match(more.text, /\+ {6}codes: true,/);
    assert.doesNotMatch(more.text, /RESEND_API_KEY|import/);
  });

  test("answering n, --dry-run and --json", async () => {
    const dir = await inited();
    const before = read(dir, "lib/auth.ts");
    const n = await run(dir, ["add", "two-step"], ["n"]);
    assert.match(n.text, /Apply this change\? \(y\/n\) n\n {2}Nothing changed\./);
    const dry = await run(dir, ["add", "passkeys", "--domain", "localhost", "--dry-run"]);
    assert.doesNotMatch(dry.text, /Apply|✓/);
    assert.equal(read(dir, "lib/auth.ts"), before);
    const j = JSON.parse((await run(dir, ["add", "email", "--provider", "resend", "--json"])).text);
    assert.equal(j.command, "add email");
    assert.equal(j.applied, true);
    assert.deepEqual(Object.keys(j.env), ["RESEND_API_KEY", "MAIL_FROM"]);
    assert.equal(j.diff[0], 'import { resend } from "kingsauth/plugins";');
  });

  test("wrong usage is refused with the fix", async () => {
    const dir = await inited();
    for (const [args, message] of [
      [["add", "email"], /--provider needs one of: resend, smtp, console/],
      [["add", "email", "--provider", "mailgun"], /--provider needs one of/],
      [["add", "email", "--provider", "resend", "--with", "sms"], /does not know "sms"/],
      [["add", "passkeys"], /--domain needs your site's host/],
      [["add", "passkeys", "--domain", "https://example.com/login"], /no https:\/\/, no port, no path/],
    ] as [string[], RegExp][]) {
      const r = await run(dir, args);
      assert.equal(r.code, 2, args.join(" "));
      assert.match(r.text, message);
    }
  });
});

describe("add email, passkeys and two-step: the code transform", () => {
  const handWritten = `// My auth settings.
import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_URL!,
  secret: process.env.KINGSAUTH_SECRET!,
  trustedOrigins: [process.env.KINGSAUTH_URL!],
  database: pgAdapter(pool),
  kingschat: {
    clientId: process.env.KINGSCHAT_CLIENT_ID!,
  },
  wallets: {
    walletKey: process.env.KINGSAUTH_WALLET_KEY,
    chains: {
      "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
    },
  },
});
`;

  test("a file with KingsChat and wallets: only the new lines are added, in order", async () => {
    const dir = nextApp({ "lib/auth.ts": handWritten });
    for (const args of [["email", "--provider", "resend"], ["passkeys", "--domain", "example.com"], ["two-step", "--app-name", "My App"]]) {
      const r = await run(dir, ["add", ...args, "--yes"]);
      assert.equal(r.code, 0, r.text);
    }
    const after = read(dir, "lib/auth.ts");
    assert.equal(after, handWritten
      .replace('import pg from "pg";\n', 'import pg from "pg";\nimport { resend } from "kingsauth/plugins";\n')
      .replace("  },\n});\n", `  },
  email: {
    provider: resend({ apiKey: process.env.RESEND_API_KEY }),
    from: process.env.MAIL_FROM,
  },
  passkeys: {
    domain: "example.com",
  },
  twoStep: { appName: "My App" },
});
`));
  });

  test("an import from kingsauth/plugins that is already there gets the name added", async () => {
    const text = handWritten.replace('import pg from "pg";', 'import { consoleMailer } from "kingsauth/plugins";\nimport pg from "pg";');
    const dir = nextApp({ "lib/auth.ts": text });
    const r = await run(dir, ["add", "email", "--provider", "resend", "--yes"]);
    assert.match(r.text, /\+ {2}import \{ consoleMailer, resend \} from "kingsauth\/plugins";/);
    assert.equal((read(dir, "lib/auth.ts").match(/from "kingsauth\/plugins"/g) ?? []).length, 1);
  });

  test("single quotes, no semicolons, four-space indent, no trailing comma and CRLF are kept", async () => {
    const odd = [
      "import { kingsAuth } from 'kingsauth'",
      "import { pgAdapter } from 'kingsauth/adapters'",
      "",
      "export const auth = kingsAuth({",
      "    baseURL: 'http://localhost:3000',",
      "    secret: process.env.KINGSAUTH_SECRET,",
      "    trustedOrigins: ['http://localhost:3000'],",
      "    database: pgAdapter(pool) // the pool is made elsewhere",
      "})",
      "",
    ].join("\r\n");
    const dir = nextApp({ "lib/auth.ts": odd });
    const r = await run(dir, ["add", "email", "--provider", "smtp", "--yes"]);
    assert.equal(r.code, 0, r.text);
    assert.equal(read(dir, "lib/auth.ts"), odd
      .replace("'kingsauth/adapters'\r\n", "'kingsauth/adapters'\r\nimport { smtp } from 'kingsauth/plugins'\r\n")
      .replace("pgAdapter(pool) // the pool", "pgAdapter(pool), // the pool")
      .replace("\r\n})", "\r\n    email: {\r\n        provider: smtp({ url: process.env.SMTP_URL }),\r\n        from: process.env.MAIL_FROM,\r\n    },\r\n})"));
  });

  test("an email block that exists gets only what is missing; the older keys are left alone and the block to paste is printed", async () => {
    const existing = handWritten.replace("  kingschat: {", '  email: {\n    provider: resend({ apiKey: process.env.RESEND_API_KEY }),\n  },\n  kingschat: {').replace('import pg from "pg";', 'import { resend } from "kingsauth/plugins";\nimport pg from "pg";');
    const dir = nextApp({ "lib/auth.ts": existing });
    const r = await run(dir, ["add", "email", "--provider", "resend", "--yes"]);
    assert.match(r.text, /\+ {6}from: process\.env\.MAIL_FROM,/);
    assert.doesNotMatch(r.text, /import/);
    const legacy = handWritten.replace("  kingschat: {", '  email: { mailer: resendMailer({ apiKey: "k", from: "a@b.co" }) },\n  passkey: { enabled: true },\n  twoFactor: { enabled: true },\n  kingschat: {');
    const old = nextApp({ "lib/auth.ts": legacy });
    for (const [args, what] of [[["email", "--provider", "resend"], /email\.mailer \(the older key\)/], [["passkeys", "--domain", "example.com"], /passkey \(the older key\)/], [["two-step"], /twoFactor \(the older key\)/]] as [string[], RegExp][]) {
      const u = await run(old, ["add", ...args, "--yes"]);
      assert.equal(u.code, 1);
      assert.match(u.text, what);
      assert.match(u.text, /Add this inside kingsAuth/);
    }
    assert.equal(read(old, "lib/auth.ts"), legacy);
  });

  test("a file that cannot be read, or has shapes it cannot place, is left alone and the block is printed", async () => {
    const broken = nextApp({ "lib/auth.ts": "export const auth = kingsAuth({ baseURL: " });
    const r = await run(broken, ["add", "email", "--provider", "resend", "--yes"]);
    assert.equal(r.code, 1);
    assert.match(r.text, /Could not change lib\/auth\.ts safely: lib\/auth\.ts could not be read as code/);
    assert.match(r.text, /Add this at the top[^]*import \{ resend \} from "kingsauth\/plugins";/);
    assert.match(r.text, /Add this inside kingsAuth\(\{ \.\.\. \}\)[^]*email: \{\n {4}provider: resend\(\{ apiKey: process\.env\.RESEND_API_KEY \}\),[^]*RESEND_API_KEY=\n {2}MAIL_FROM=/);
    assert.equal(read(broken, "lib/auth.ts"), "export const auth = kingsAuth({ baseURL: ");

    const spread = nextApp({ "lib/auth.ts": 'import { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({ ...base, database });\n' });
    const s = await run(spread, ["add", "two-step", "--yes"]);
    assert.equal(s.code, 1);
    assert.match(s.text, /Could not change lib\/auth\.ts safely: the settings use a spread/);
    assert.match(s.text, /twoStep: \{\},/);
    const j = JSON.parse((await run(spread, ["add", "passkeys", "--domain", "localhost", "--json"])).text);
    assert.equal(j.applied, false);
    assert.match(j.reason, /spread/);
    assert.ok(j.paste.some((l: string) => l.includes('domain: "localhost"')));
  });

  test("SvelteKit and Astro files read their environment the way the file already does", async () => {
    const svelte = nextApp({
      "package.json": JSON.stringify({ name: "a", dependencies: { "@sveltejs/kit": "2", kingsauth: "*", pg: "*" } }),
      "src/lib/server/auth.ts": 'import { env } from "$env/dynamic/private";\nimport { kingsAuth } from "kingsauth";\nexport const auth = kingsAuth({\n  secret: env.KINGSAUTH_SECRET,\n  database,\n});\n',
    });
    const r = await run(svelte, ["add", "email", "--provider", "resend", "--yes"]);
    assert.match(read(svelte, "src/lib/server/auth.ts"), /resend\(\{ apiKey: env\.RESEND_API_KEY \}\),\n {4}from: env\.MAIL_FROM,/);
    assert.equal(r.code, 0, r.text);
  });
});
