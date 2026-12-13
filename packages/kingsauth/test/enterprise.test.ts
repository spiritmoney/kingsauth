// The enterprise build through the real package: a company signs someone in
// with SAML. The package must load the enterprise engine on its own, the
// host (node:crypto) checks the RSA signature, and a changed assertion must
// get nowhere. The key below belongs to this test only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createSign } from "node:crypto";
import { kingsAuth, memoryAdapter } from "../src/index.ts";

const KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCjjWjevqf+syBM
z692npJGmIwovmFymByMnUqF1lM3bu/qI3UIB9at/FjKerENsLB2TZ6Fr1jB2Wdp
z4ifgH2dQsFtCho/MQ0d2B88If2JemYo9wyS6Y0I7LX9OIDAULA6ZRjWq0h7ZYcK
xzZqE7pIkZ/HnuSDZNHMVtRoiLpB8ObukgIXk59JgI4l08R0CaDA8NwrmI/4+hqw
rdSnyozF2BNuuAKOn6N9KQmJxBjyfWGha6AXm0Q32iWVablJlIyNz3KvzWDtgY8D
0LwhHwoWaqGlS/KBTHqTRl+iOnm9FbAy4EvSyrkd/DavmYe+D3NyoPASsrgdscIw
FWFQbwwtAgMBAAECggEABR5Q0N/AnCz47s51HE48H694e3Hx1MdD5XaqtWOOuSZk
pbw0VmsAYfOKx9NtJROJgjpNortpGK/4F4yiJvO7eqdzLDlrttyPH4b6+0PJDnth
JRkOMK7UdhoKXAFfriUYTsuJKnazzwDPaBvx7QHvC4RbLsEfP6lxE2cIQLk+sv+N
M+slZe46Pv7ycmvGohy7w2+qWXyfGpOZG4KUcOi3WMMpfkDk2OqlKScCjtRSRItV
OKrrlultBU1oHVPTeFtYvZaaI/P1ULvl5onV+GO2rqo5+7ZEP6qvTY7+tntA/NIw
iZcZvcfZ/Hz3dh4bWT2/ZGVbP1xMJ9OpxRdzmRXLYQKBgQDbZX6LPRniofAR7ZPt
sCT/LeHJpJyvyTV+Izta0Nu7G9/89FRFgYhJ6zC3qU4v3T40ld7xHdl1i0/cLAAs
bit4vKc48vkw/PZftaUg/q++bGJAun9Y/IsdOZGBWbHBx2QoIpBOZDzfhata01XF
xo/CtZ3ks5k9i5d3xlbxG0sLyQKBgQC+1ssn1aeF1PlGwIWa3e8hnZ1kA44WdRQo
1WGBxFDEv3+7bzuI5rX7m682j9gBMIG7lhQz7UX/QwQuXBB0vpm+c0B5Uzihr7yo
csZQ1xWq+i0+WbsBX/FMWEvc+cdRebpZSOZab3qIS+8CKzP497yFqJLA5BYrS9pv
Q8WXdT9nRQKBgBQfdALbYNNrnPRYARhs7ofFMo9nHMP2xYRDQP9sZqr7vIib9FrH
rbNx8e72hWhYd4slL+SXo0lntLRyCLYKiMwzKXdMudRnb0WKCJJFKeNiV4SuVl3Y
E/5jOFhP3MD0Q9h2ixvVj8vEm9nhxl00gB0QwWGno2eEtSjUNUc6BKEZAoGAPvS1
CGsfXLMpmQGiEbjtTnWkmn3hvd7Zy665AAo3avCRvs+vIDacCmkNoD5Lz/ikk7Gq
8IZx9QeytWiBtUG7jmyO9HdT02MaJafXbIvIBiOKEWugmY+BFuJ6BGgSLPqvUw0N
kP/9uED0lA6UkqmHc8BsyV11Qss/QD1nTdPMGtECgYAggU/Ml+QR5rra4D7Q96dV
dC31w6Z09L4ydTZqgQ0As3PIrEkz+3aLSl6ZVcP/IkQ+OTA5F4wMZkRG5KObyvE8
a+iNsRdjY1Jq9kdNONt5HNAAMg1B8sXv7zhkVRXyE1PwQGeEWJlqrJZdUOy41LdW
FO4xQhlYFyjAQAK/yOwdmQ==
-----END PRIVATE KEY-----
`;
const CERT = `-----BEGIN CERTIFICATE-----
MIIDCTCCAfGgAwIBAgIURGKhVU0J7CTs4m/mNziMJNuMVuIwDQYJKoZIhvcNAQEL
BQAwEzERMA8GA1UEAwwIdGVzdCBpZHAwIBcNMjYxMjEzMDEyNDA3WhgPMjEyNjEx
MTkwMTI0MDdaMBMxETAPBgNVBAMMCHRlc3QgaWRwMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAo41o3r6n/rMgTM+vdp6SRpiMKL5hcpgcjJ1KhdZTN27v
6iN1CAfWrfxYynqxDbCwdk2eha9Ywdlnac+In4B9nULBbQoaPzENHdgfPCH9iXpm
KPcMkumNCOy1/TiAwFCwOmUY1qtIe2WHCsc2ahO6SJGfx57kg2TRzFbUaIi6QfDm
7pICF5OfSYCOJdPEdAmgwPDcK5iP+PoasK3Up8qMxdgTbrgCjp+jfSkJicQY8n1h
oWugF5tEN9ollWm5SZSMjc9yr81g7YGPA9C8IR8KFmqhpUvygUx6k0Zfojp5vRWw
MuBL0sq5Hfw2r5mHvg9zcqDwErK4HbHCMBVhUG8MLQIDAQABo1MwUTAdBgNVHQ4E
FgQUBO+s0bxxDja8tBe+rQlT+0O1Q4owHwYDVR0jBBgwFoAUBO+s0bxxDja8tBe+
rQlT+0O1Q4owDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEACXtM
5FOVggdY0ZH4dn8T1cG5NKZeMxH95n/CTmEHSGPzzDdHbUk8Xl0IjTzk8iMcpjt5
ZFAwzKqG2OqGomK8PMHjBbWGMwMWtD+BvKMvauxHYsZDVIMwWG8hJYd10M2bBeyI
Brgt4qXLyLceEeJXiKeA6xCWTgMZeBr9nUjJiI0LrDyWFii++cv3E7L1xmzN4WwX
8q08yez0lg8LgvTaEgEjrti245en7shubKwoROggWzOuCGJnUVgJHG5M04RBVmMF
gqVu21ZbTOcKB6CaPajKDaaaIpWrTmaLKnith2bjLzqhpG5Y3batymxUnP1LznEq
ytjJvtoh+2rnPgHgVA==
-----END CERTIFICATE-----
`;

const origin = "http://localhost:3000";
const acs = origin + "/api/auth/saml/acme/acs";
const entity = "https://idp.acme.test/entity";
const spEntity = origin + "/api/auth/saml/acme/metadata";
const ns = { saml: "urn:oasis:names:tc:SAML:2.0:assertion", samlp: "urn:oasis:names:tc:SAML:2.0:protocol", ds: "http://www.w3.org/2000/09/xmldsig#" };
const exc = "http://www.w3.org/2001/10/xml-exc-c14n#";

function signedResponse(requestId: string, now: Date, email: string) {
  const t = (ms: number) => new Date(now.getTime() + ms).toISOString().replace(/\.\d+Z$/, "Z");
  const issuer = `<saml:Issuer>${entity}</saml:Issuer>`;
  const rest =
    `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${email}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${requestId}" NotOnOrAfter="${t(300000)}" Recipient="${acs}"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions NotBefore="${t(-60000)}" NotOnOrAfter="${t(300000)}"><saml:AudienceRestriction><saml:Audience>${spEntity}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>Ruth Obi</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>`;
  const canon = `<saml:Assertion xmlns:saml="${ns.saml}" ID="_a1" IssueInstant="${t(0)}" Version="2.0">${issuer}${rest}</saml:Assertion>`;
  const digest = createHash("sha256").update(canon).digest("base64");
  const inner =
    `<ds:CanonicalizationMethod Algorithm="${exc}"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod>` +
    `<ds:Reference URI="#_a1"><ds:Transforms><ds:Transform Algorithm="${ns.ds}enveloped-signature"></ds:Transform><ds:Transform Algorithm="${exc}"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference>`;
  const sig = createSign("RSA-SHA256").update(`<ds:SignedInfo xmlns:ds="${ns.ds}">${inner}</ds:SignedInfo>`).sign(KEY, "base64");
  const signature = `<ds:Signature xmlns:ds="${ns.ds}"><ds:SignedInfo>${inner}</ds:SignedInfo><ds:SignatureValue>${sig}</ds:SignatureValue></ds:Signature>`;
  return (
    `<samlp:Response xmlns:samlp="${ns.samlp}" xmlns:saml="${ns.saml}" ID="_r1" Version="2.0" InResponseTo="${requestId}" Destination="${acs}">` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"></samlp:StatusCode></samlp:Status>` +
    `<saml:Assertion ID="_a1" IssueInstant="${t(0)}" Version="2.0">${issuer}${signature}${rest}</saml:Assertion></samlp:Response>`
  );
}

async function start(auth: ReturnType<typeof kingsAuth>) {
  const r = await auth.handler(new Request(origin + "/api/auth/sign-in/saml/acme?callbackURL=/home", { redirect: "manual" }));
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get("location")!);
  const req = Buffer.from(to.searchParams.get("SAMLRequest")!, "base64");
  const requestId = /ID="(_[0-9a-f]+)"/.exec(req.toString())![1];
  return { requestId, state: to.searchParams.get("RelayState")!, cookie: r.headers.getSetCookie()[0].split(";")[0] };
}

function post(auth: ReturnType<typeof kingsAuth>, xml: string, state: string, cookie: string) {
  return auth.handler(new Request(acs, {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: "https://idp.acme.test" },
    body: new URLSearchParams({ SAMLResponse: Buffer.from(xml).toString("base64"), RelayState: state }).toString(),
  }));
}

const config = () => ({
  baseURL: origin, secret: "e".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
  password: { breachCheck: false },
  saml: { providers: [{ id: "acme", entityId: entity, ssoUrl: "https://idp.acme.test/sso", certificates: [CERT] }] },
});

test("SAML: the package loads the enterprise engine and a signed assertion signs the person in", async () => {
  const auth = kingsAuth(config());
  const ok = await (await auth.handler(new Request(origin + "/api/auth/ok"))).json();
  assert.equal(ok.enterprise, true);
  const { requestId, state, cookie } = await start(auth);
  const r = await post(auth, signedResponse(requestId, new Date(), "ruth@acme.test"), state, cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/home");
  const session = r.headers.getSetCookie().find((c) => c.includes("kingsauth.session"))!.split(";")[0];
  const me = await (await auth.handler(new Request(origin + "/api/auth/session", { headers: { cookie: session } }))).json();
  assert.equal(me.user.email, "ruth@acme.test");
  assert.equal(me.user.name, "Ruth Obi");
});

test("SAML: an assertion changed after signing is refused", async () => {
  const auth = kingsAuth(config());
  const { requestId, state, cookie } = await start(auth);
  const xml = signedResponse(requestId, new Date(), "ruth@acme.test").replace(">ruth@acme.test<", ">boss@acme.test<");
  const r = await post(auth, xml, state, cookie);
  assert.equal(r.status, 302);
  assert.match(r.headers.get("location")!, /error=saml_signature_invalid/);
  assert.equal(r.headers.getSetCookie().some((c) => c.includes("kingsauth.session")), false);
});

test("without an enterprise option the main engine is loaded", async () => {
  const { saml: _, ...plain } = config();
  const auth = kingsAuth(plain);
  const ok = await (await auth.handler(new Request(origin + "/api/auth/ok"))).json();
  assert.equal(ok.enterprise, false);
});

test("sign in with KingsAuth: an app gets an ID token signed with the published key", async () => {
  const { createPublicKey, verify, randomBytes } = await import("node:crypto");
  const auth = kingsAuth({
    ...config(),
    saml: undefined,
    emailAndPassword: { enabled: true },
    oidcProvider: {
      enabled: true, loginPage: "/sign-in", consentPage: "/consent",
      clients: [{ id: "own", redirectUris: ["https://own.test/cb"], firstParty: true }],
    },
  });
  const call = (path: string, init: RequestInit = {}) => auth.handler(new Request(origin + "/api/auth" + path, { redirect: "manual", ...init }));
  const up = await call("/sign-up/email", {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email: "ruth@example.com", password: "correct horse battery", name: "Ruth" }),
  });
  assert.equal(up.status, 200);
  const cookie = up.headers.getSetCookie()[0].split(";")[0];

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    client_id: "own", redirect_uri: "https://own.test/cb", response_type: "code", scope: "openid profile email",
    state: "s", nonce: "n", code_challenge: challenge, code_challenge_method: "S256",
  });
  const authz = await call("/oidc/authorize?" + q, { headers: { cookie } });
  assert.equal(authz.status, 302);
  const code = new URL(authz.headers.get("location")!).searchParams.get("code")!;
  const tokenRes = await call("/oidc/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: "https://own.test/cb", code_verifier: verifier, client_id: "own" }).toString(),
  });
  assert.equal(tokenRes.status, 200);
  const tok = await tokenRes.json();
  const [h, p, s] = tok.id_token.split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const jwks = await (await call("/oidc/jwks")).json();
  const jwk = jwks.keys.find((k: any) => k.kid === header.kid);
  assert.ok(verify("sha256", Buffer.from(h + "." + p), { key: createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.equal(claims.email, "ruth@example.com");
  assert.equal(claims.name, "Ruth");
  assert.equal(claims.nonce, "n");
  assert.equal(claims.aud, "own");
});

test("log drains: audit events reach the endpoint signed, in a batch", async () => {
  const { createServer } = await import("node:http");
  const { createHmac } = await import("node:crypto");
  const received: { body: string; sig: string }[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    received.push({ body, sig: String(req.headers["x-kingsauth-signature"]) });
    res.writeHead(204).end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const secret = "d".repeat(40);
  try {
    const auth = kingsAuth({
      ...config(), saml: undefined, emailAndPassword: { enabled: true },
      logDrains: { enabled: true, url: `http://127.0.0.1:${(server.address() as any).port}/in`, secret, batchSize: 1 },
    });
    const up = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
      method: "POST", headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ email: "ruth@example.com", password: "correct horse battery" }),
    }));
    assert.equal(up.status, 200);
    const rep = await auth.drainLogs();
    assert.ok(rep.sent >= 1 && !rep.failing, JSON.stringify(rep));
    assert.ok(received.length >= 1);
    const { body, sig } = received[0];
    const t = /t=(\d+)/.exec(sig)![1];
    assert.equal(/v1=([0-9a-f]+)/.exec(sig)![1], createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"));
    // Events from the same millisecond can arrive in either order.
    assert.ok(received.flatMap((r) => JSON.parse(r.body).events).some((e: { type: string }) => e.type === "user.created"));
  } finally {
    server.close();
  }
});

test("sentinel: the package loads the enterprise engine and stops an impossible trip", async () => {
  const auth = kingsAuth({
    ...config(), saml: undefined, emailAndPassword: { enabled: true },
    sentinel: { enabled: true, impossibleTravel: { action: "block" }, geo: { latitudeHeader: "x-lat", longitudeHeader: "x-lon" } },
  });
  const ok = await (await auth.handler(new Request(origin + "/api/auth/ok"))).json();
  assert.equal(ok.enterprise, true);
  const call = (path: string, body: object, lat: string, lon: string) =>
    auth.handler(new Request(origin + path, {
      method: "POST", headers: { "content-type": "application/json", origin, "x-lat": lat, "x-lon": lon },
      body: JSON.stringify(body),
    }));
  const creds = { email: "ruth@example.com", password: "correct horse battery" };
  assert.equal((await call("/api/auth/sign-up/email", creds, "6.52", "3.38")).status, 200);
  assert.equal((await call("/api/auth/sign-in/email", creds, "6.52", "3.38")).status, 200);
  const far = await call("/api/auth/sign-in/email", creds, "52.52", "13.40");
  assert.equal(far.status, 403);
  assert.equal((await far.json()).error.code, "sentinel_blocked");
});
