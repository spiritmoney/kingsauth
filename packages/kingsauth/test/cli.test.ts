import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { init, parseArgs, parseEnvFile, cliFlags } from "../src/cli.ts";
import { doctor, failed, kingsChatCallbackURL } from "../src/doctor.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "kingsauth-cli-"));
const good = { KINGSAUTH_SECRET: "s".repeat(40), KINGSAUTH_BASE_URL: "https://app.example.com", DATABASE_URL: "postgres://x" };
const find = (checks: ReturnType<typeof doctor>, name: string) => checks.find((c) => c.name === name)!;

test("init writes auth.ts and .env with the KingsChat flags", () => {
  const dir = tmp();
  const out = init(dir, parseArgs(
    ["--base-url", "https://app.example.com", "--kingschat-client-id", "cid-1", "--kingschat-api-key=key-1"], cliFlags.init));
  const env = parseEnvFile(readFileSync(join(dir, ".env"), "utf8"));
  assert.equal(env.KINGSCHAT_CLIENT_ID, "cid-1");
  assert.equal(env.KINGSCHAT_API_KEY, "key-1");
  assert.equal(env.KINGSAUTH_BASE_URL, "https://app.example.com");
  assert.ok(env.KINGSAUTH_SECRET.length >= 32);
  const auth = readFileSync(join(dir, "auth.ts"), "utf8");
  assert.match(auth, /kingschat: \{/);
  assert.ok(!auth.includes("key-1"), "the API key must stay out of auth.ts");
  assert.ok(out.join("\n").includes("https://app.example.com/api/auth/callback/kingschat"));
  assert.ok(out.join("\n").includes("not listed in .gitignore"));
});

test("init without KingsChat flags leaves KingsChat out", () => {
  const dir = tmp();
  init(dir, parseArgs([], cliFlags.init));
  assert.ok(!readFileSync(join(dir, "auth.ts"), "utf8").includes("kingschat"));
  assert.ok(!("KINGSCHAT_CLIENT_ID" in parseEnvFile(readFileSync(join(dir, ".env"), "utf8"))));
});

test("init never overwrites what is there", () => {
  const dir = tmp();
  writeFileSync(join(dir, "auth.ts"), "mine");
  writeFileSync(join(dir, ".env"), "KINGSAUTH_SECRET=keep-me");
  writeFileSync(join(dir, ".gitignore"), ".env\n");
  const out = init(dir, parseArgs(["--kingschat-client-id", "cid"], cliFlags.init));
  assert.equal(readFileSync(join(dir, "auth.ts"), "utf8"), "mine");
  const env = parseEnvFile(readFileSync(join(dir, ".env"), "utf8"));
  assert.equal(env.KINGSAUTH_SECRET, "keep-me");
  assert.equal(env.KINGSCHAT_CLIENT_ID, "cid");
  assert.ok(!out.join("\n").includes("not listed in .gitignore"));
});

test("an API key without a client ID is refused", () => {
  assert.throws(() => init(tmp(), parseArgs(["--kingschat-api-key", "k"], cliFlags.init)), /needs --kingschat-client-id/);
});

test("unknown flags are refused", () => {
  assert.throws(() => parseArgs(["--nope"], cliFlags.init), /Unknown option --nope/);
  assert.throws(() => parseArgs(["--kingschat-client-id"], cliFlags.init), /needs a value/);
});

test("doctor: a good setup passes", () => {
  const checks = doctor({ ...good, KINGSCHAT_CLIENT_ID: "cid" });
  assert.equal(failed(checks), false);
  assert.equal(find(checks, "KingsChat client ID").level, "ok");
  assert.match(find(checks, "KingsChat callback URL").message, /https:\/\/app\.example\.com\/api\/auth\/callback\/kingschat/);
});

test("doctor: KingsChat checks run when the API key is set but the client ID is missing", () => {
  const checks = doctor({ ...good, KINGSCHAT_API_KEY: "k" });
  assert.equal(find(checks, "KingsChat client ID").level, "fail");
});

test("doctor: KingsChat is skipped when unused, and forced by --kingschat", () => {
  assert.equal(find(doctor(good), "KingsChat").level, "ok");
  assert.equal(find(doctor(good, { kingschat: true }), "KingsChat client ID").level, "fail");
});

test("doctor: the callback URL must be https or localhost", () => {
  const at = (u: string) => find(doctor({ ...good, KINGSAUTH_BASE_URL: u, KINGSCHAT_CLIENT_ID: "c" }), "KingsChat callback URL").level;
  assert.equal(at("https://app.example.com"), "ok");
  assert.equal(at("http://localhost:3000"), "ok");
  assert.equal(at("http://127.0.0.1:8080"), "ok");
  assert.equal(at("http://[::1]:3000"), "ok");
  assert.equal(at("http://app.example.com"), "fail");
  assert.equal(at("http://localhost.evil.example"), "fail");
  assert.equal(at("not a url"), "fail");
});

test("doctor: other settings", () => {
  assert.equal(find(doctor({ ...good, KINGSAUTH_SECRET: "short" }), "secret").level, "fail");
  assert.equal(find(doctor({ ...good, KINGSAUTH_SECRET: undefined }), "secret").level, "fail");
  assert.equal(find(doctor({ ...good, DATABASE_URL: undefined }), "database").level, "warn");
  assert.equal(find(doctor({ ...good, DATABASE_URL: undefined, NODE_ENV: "production" }), "database").level, "fail");
  assert.equal(find(doctor({ ...good, KINGSAUTH_BASE_URL: "http://app.example.com" }), "base URL").level, "warn");
});

test("doctor: a KingsChat key with a public prefix is flagged", () => {
  const checks = doctor({ ...good, KINGSCHAT_CLIENT_ID: "c", NEXT_PUBLIC_KINGSCHAT_API_KEY: "k" });
  assert.equal(find(checks, "KingsChat key exposure").level, "fail");
});

test("the command line works end to end", () => {
  const dir = tmp();
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { PATH: process.env.PATH } });
  const made = run("init", "--dir", dir, "--base-url", "https://app.example.com", "--kingschat-client-id", "cid");
  assert.equal(made.status, 0, made.stderr);
  assert.ok(existsSync(join(dir, "auth.ts")));
  assert.equal(run("doctor", "--dir", dir).status, 0);
  writeFileSync(join(dir, ".env"), "KINGSAUTH_BASE_URL=http://app.example.com\nKINGSCHAT_CLIENT_ID=cid\nKINGSAUTH_SECRET=" + "s".repeat(40));
  const bad = run("doctor", "--dir", dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL {2}KingsChat callback URL/);
  assert.match(run("secret").stdout.trim(), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(run("nope").status, 1);
});

test("callback URL helper", () => {
  assert.equal(kingsChatCallbackURL("https://a.example/"), "https://a.example/api/auth/callback/kingschat");
});
