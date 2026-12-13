// A small stand-in for KingsChat's token, certificate and profile endpoints,
// so tests run the real engine against real HTTP without the network.
import { createServer, type Server } from "node:http";
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const read = (f: string) => readFileSync(join(fixtures, f), "utf8");
export const keys = {
  one: { kid: "key-1", priv: read("kingschat-test-key-1.pem"), cert: read("kingschat-test-cert-1.pem") },
  two: { kid: "key-2", priv: read("kingschat-test-key-2.pem"), cert: read("kingschat-test-cert-2.pem") },
};

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export class FakeKingsChat {
  server!: Server;
  url = "";
  clientId = "client-123";
  signWith = keys.one;
  published = [keys.one];
  codes = new Map<string, string>();
  refreshes = new Map<string, string>();
  issued: string[] = [];
  profile: object | undefined;
  profileHeaders: Record<string, string | string[] | undefined> = {};
  claims: (c: Record<string, unknown>) => void = () => {};
  private n = 0;

  async start() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
        const send = (status: number, json: unknown) => {
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
        };
        if (req.url === "/oauth2/certs") {
          return send(200, { certificates: this.published.map((k) => ({ kid: k.kid, pem_certificate: k.cert })) });
        }
        if (req.url === "/developer/api/user/profile") {
          this.profileHeaders = req.headers;
          return this.profile ? send(200, { profile: this.profile }) : send(403, { code: "project_cannot_access_profile" });
        }
        if (req.url === "/developer/api/oauth2/token") {
          let sub: string | undefined;
          if (body.grant_type === "code") {
            if (body.client_id !== this.clientId) return send(403, { code: "invalid_client" });
            sub = this.codes.get(body.code);
            if (!sub) return send(422, { user_message: "That sign-in code has expired." });
            this.codes.delete(body.code);
          } else if (body.grant_type === "refresh_token") {
            sub = this.refreshes.get(body.refresh_token);
            if (!sub) return send(422, { user_message: "Please sign in again." });
            this.refreshes.delete(body.refresh_token);
          }
          const access = this.mint(sub!);
          const refresh = `refresh-${sub}-${++this.n}`;
          this.refreshes.set(refresh, sub!);
          this.issued.push(access, refresh);
          return send(200, { access_token: access, refresh_token: refresh, expires_in_millis: 3_600_000 });
        }
        send(404, { code: "not_found" });
      });
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as any).port}`;
    return this;
  }

  stop() { return new Promise<void>((r) => this.server.close(() => r())); }

  newCode(sub: string) {
    const code = `code-${sub}-${++this.n}`;
    this.codes.set(code, sub);
    return code;
  }

  mint(sub: string) {
    const claims: Record<string, unknown> = {
      iss: "kingschat", acid: this.clientId, sub, aud: ["send_chat_message"], exp: Date.now() + 3_600_000,
    };
    this.claims(claims);
    const signing = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid: this.signWith.kid })) + "." + b64(JSON.stringify(claims));
    return signing + "." + b64(createSign("sha256").update(signing).sign(this.signWith.priv));
  }
}
