// The sign-in side of kingsauth/client: email and password, codes, links,
// passkeys, two-step verification, password reset, changing the email, the
// session. Every method answers { data, error } and never throws: `error` is
// { code, message, status } with the same stable code the route answers with
// (see errors.md). The passkey methods run the browser's WebAuthn steps for you.

/** The person, as the routes answer. `email` is null for people who signed in with KingsChat and have none. */
export interface User {
  id: string;
  email: string | null;
  name: string;
  emailVerified: boolean;
  role: string | null;
}

export interface AuthError {
  /** Stable. Switch on this, not on `message`. */
  code: string;
  message: string;
  status: number;
}

export type Result<T> = { data: T; error: null } | { data: null; error: AuthError };

export type SecondStepMethod = "totp" | "backup_code" | "passkey";

/** What a sign-in answers: the person, or that a second step is needed first. */
export type SignInData =
  | { user: User; secondStep?: undefined }
  | { secondStep: true; methods: SecondStepMethod[]; user?: undefined };

export interface AuthSession {
  id: string;
  expiresAt: number;
  /** True while a recent sign-in or step-up lets sensitive actions go ahead. */
  stepUpFresh: boolean;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  transports: string[];
  backedUp: boolean;
}

export interface AuthOptions {
  /**
   * Called when a sign-in needs the second step. Show your code box; when
   * the person has typed it, call `client.twoStep.verify(code)`. The sign-in
   * call you are waiting on then finishes with the person. Without this,
   * sign-in answers `{ secondStep: true }` and you call `verify` yourself.
   */
  onSecondStep?: (info: { methods: SecondStepMethod[] }) => void | Promise<void>;
}

type Request = <T = any>(method: string, route: string, body?: unknown) => Promise<T>;

const b64urlToBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const bytesToB64url = (b: ArrayBuffer | null | undefined): string | undefined => {
  if (!b) return undefined;
  let s = "";
  for (const x of new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const nav = () => (globalThis as any).navigator as { credentials?: { create(o: any): Promise<any>; get(o: any): Promise<any> } } | undefined;

function failure(code: string, message: string, status = 0): { data: null; error: AuthError } {
  return { data: null, error: { code, message, status } };
}

/** Options as the server sends them (base64url text) become what navigator.credentials wants. */
function creationOptions(o: any): any {
  const P = (globalThis as any).PublicKeyCredential;
  if (P?.parseCreationOptionsFromJSON) return P.parseCreationOptionsFromJSON(o);
  return {
    ...o,
    challenge: b64urlToBytes(o.challenge),
    user: { ...o.user, id: b64urlToBytes(o.user.id) },
    excludeCredentials: (o.excludeCredentials ?? []).map((c: any) => ({ ...c, id: b64urlToBytes(c.id) })),
  };
}

function requestOptions(o: any): any {
  const P = (globalThis as any).PublicKeyCredential;
  if (P?.parseRequestOptionsFromJSON) return P.parseRequestOptionsFromJSON(o);
  return { ...o, challenge: b64urlToBytes(o.challenge), allowCredentials: (o.allowCredentials ?? []).map((c: any) => ({ ...c, id: b64urlToBytes(c.id) })) };
}

/** What the server reads: the credential as text, the shape PublicKeyCredential.toJSON() gives. */
function credentialJSON(c: any): unknown {
  if (typeof c.toJSON === "function") return c.toJSON();
  const r = c.response;
  return {
    id: c.id, rawId: bytesToB64url(c.rawId), type: c.type,
    response: {
      clientDataJSON: bytesToB64url(r.clientDataJSON),
      attestationObject: bytesToB64url(r.attestationObject),
      authenticatorData: bytesToB64url(r.authenticatorData),
      signature: bytesToB64url(r.signature),
      userHandle: bytesToB64url(r.userHandle),
      transports: typeof r.getTransports === "function" ? r.getTransports() : undefined,
    },
  };
}

type Ask = { kind: "create" | "get"; options: any };

/** Runs one WebAuthn step in the browser. A cancelled prompt and a device without passkeys are told apart. */
async function ceremony({ kind, options }: Ask): Promise<{ ok: true; credential: unknown } | { ok: false; error: AuthError }> {
  const credentials = nav()?.credentials;
  if (!credentials || !(globalThis as any).PublicKeyCredential) {
    return { ok: false, error: { code: "passkey_unsupported", message: "This browser or device cannot use passkeys.", status: 0 } };
  }
  try {
    const publicKey = kind === "create" ? creationOptions(options) : requestOptions(options);
    const credential = await (kind === "create" ? credentials.create({ publicKey }) : credentials.get({ publicKey }));
    if (!credential) return { ok: false, error: { code: "passkey_cancelled", message: "No passkey was chosen.", status: 0 } };
    return { ok: true, credential: credentialJSON(credential) };
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === "NotAllowedError" || name === "AbortError") {
      return { ok: false, error: { code: "passkey_cancelled", message: "The passkey prompt was cancelled or timed out.", status: 0 } };
    }
    if (name === "InvalidStateError") {
      return { ok: false, error: { code: "passkey_exists", message: "This device already has a passkey for this account.", status: 0 } };
    }
    return { ok: false, error: { code: "passkey_failed", message: String((err as Error)?.message ?? err), status: 0 } };
  }
}

export function authApi(request: Request, options: AuthOptions = {}) {
  // Runs a route and turns a thrown KingsAuthError into { data: null, error }.
  async function call<T>(method: string, route: string, body?: unknown): Promise<Result<T>> {
    try {
      return { data: await request<T>(method, route, body), error: null };
    } catch (err) {
      const e = err as { code?: string; message?: string; status?: number };
      if (e?.code) return failure(e.code, e.message ?? "", e.status ?? 0);
      return failure("network_error", "KingsAuth could not be reached. Check your connection and try again.", 0);
    }
  }

  // A sign-in that needs the second step waits here for client.twoStep.verify.
  let waiting: { resolve: (r: Result<SignInData>) => void } | undefined;

  /** The answer of any sign-in route, settled into what the caller gets. */
  async function settle(r: Result<any>): Promise<Result<SignInData>> {
    if (r.error) return r;
    const body = r.data;
    if (body?.twoFactorRequired) {
      const methods = (body.methods ?? []) as SecondStepMethod[];
      if (!options.onSecondStep) return { data: { secondStep: true, methods }, error: null };
      waiting?.resolve(failure("two_factor_expired", "A newer sign-in replaced this one.", 400));
      return new Promise<Result<SignInData>>((resolve) => {
        // The server forgets a sign-in that waits too long; so does the client.
        const timer = setTimeout(() => {
          if (waiting?.resolve === done) waiting = undefined;
          resolve(failure("two_factor_expired", "This sign-in has expired. Sign in again.", 400));
        }, 5 * 60_000);
        (timer as { unref?: () => void }).unref?.();
        const done = (r: Result<SignInData>) => { clearTimeout(timer); resolve(r); };
        waiting = { resolve: done };
        Promise.resolve()
          .then(() => options.onSecondStep!({ methods }))
          .catch((err) => {
            waiting = undefined;
            done(failure("second_step_failed", String((err as Error)?.message ?? err)));
          });
      });
    }
    if (body?.user) return { data: { user: body.user as User }, error: null };
    return failure("unexpected_answer", "KingsAuth answered in a way the client does not know. Update kingsauth.", 0);
  }

  // After a second-step call: finish the sign-in that is waiting, if there is one.
  const finishSecondStep = async (r: Result<any>): Promise<Result<{ user: User }>> => {
    if (r.error) {
      if (["two_factor_expired", "too_many_attempts"].includes(r.error.code) && waiting) {
        const w = waiting;
        waiting = undefined;
        w.resolve(r);
      }
      return r;
    }
    const out = await settle(r);
    if (out.error) return out;
    const w = waiting;
    waiting = undefined;
    w?.resolve(out);
    return out as Result<{ user: User }>;
  };

  const signUp = {
    /** Makes an account and signs the person in. `verificationSent` means a link was emailed first (see `email.verifyOnSignUp`). */
    email: async (input: { name?: string; email: string; password: string; callbackURL?: string }): Promise<Result<{ user: User | null; verificationSent: boolean }>> => {
      const r = await call<any>("POST", "/sign-up/email", input);
      if (r.error) return r;
      return { data: { user: r.data.user ?? null, verificationSent: r.data.status === "verification_sent" }, error: null };
    },
  };

  const signIn = {
    email: async (input: { email: string; password: string }): Promise<Result<SignInData>> =>
      settle(await call("POST", "/sign-in/email", input)),
    code: {
      /** Emails a 6 digit code. The answer is the same whether or not the address has an account. */
      send: (email: string) => call<{ status: "sent" }>("POST", "/email-otp/send", { email, type: "sign-in" }),
      verify: async (email: string, code: string, extra: { name?: string } = {}): Promise<Result<SignInData>> =>
        settle(await call("POST", "/sign-in/email-otp", { email, otp: code, ...extra })),
    },
    /** Emails a sign-in link. It lands on `callbackURL`, a page on your site. */
    link: (email: string, input: { callbackURL?: string; name?: string } = {}) =>
      call<{ status: "sent" }>("POST", "/sign-in/magic-link", { email, ...input }),
    /** Asks the device for a passkey and signs in with it. */
    passkey: async (): Promise<Result<SignInData>> => {
      const opts = await call<{ options: unknown }>("POST", "/passkey/authenticate/options", {});
      if (opts.error) return opts;
      const c = await ceremony({ kind: "get", options: opts.data.options });
      if (!c.ok) return { data: null, error: c.error };
      return settle(await call("POST", "/passkey/authenticate/verify", { credential: c.credential }));
    },
  };

  const passkey = {
    /** Makes a passkey on this device for the signed-in person. */
    add: async (input: { name?: string } = {}): Promise<Result<{ passkey: PasskeyInfo }>> => {
      const opts = await call<{ options: unknown }>("POST", "/passkey/register/options", {});
      if (opts.error) return opts;
      const c = await ceremony({ kind: "create", options: opts.data.options });
      if (!c.ok) return { data: null, error: c.error };
      return call("POST", "/passkey/register/verify", { credential: c.credential, name: input.name ?? "" });
    },
    list: async (): Promise<Result<{ passkeys: PasskeyInfo[] }>> => call("GET", "/passkeys"),
    /** Takes a passkey away. Needs a recent sign-in (see `stepUp`). */
    remove: (id: string) => call<{ status: "deleted" }>("POST", "/passkey/delete", { id }),
    rename: (id: string, name: string) => call<{ passkey: PasskeyInfo }>("POST", "/passkey/rename", { id, name }),
  };

  const twoStep = {
    /** Starts setting up an authenticator app. Show `qrCodeUri` as a QR code (and `secret` for typing by hand), then call `confirm`. */
    enable: async (): Promise<Result<{ qrCodeUri: string; secret: string }>> => {
      const r = await call<{ uri: string; secret: string }>("POST", "/two-factor/totp/setup", {});
      return r.error ? r : { data: { qrCodeUri: r.data.uri, secret: r.data.secret }, error: null };
    },
    /** The first code from the app turns two-step on. `backupCodes` are shown once: have the person keep them. */
    confirm: (code: string) => call<{ status: "enabled"; backupCodes: string[] }>("POST", "/two-factor/totp/enable", { code }),
    disable: () => call<{ status: "disabled" }>("POST", "/two-factor/disable", {}),
    /** The second step of a sign-in: a code from the app, or a backup code. */
    verify: async (code: string): Promise<Result<{ user: User }>> => {
      const clean = String(code ?? "").trim();
      const body = /^\d{6}$/.test(clean.replace(/\s/g, "")) ? { code: clean.replace(/\s/g, "") } : { backupCode: clean };
      return finishSecondStep(await call("POST", "/two-factor/verify", body));
    },
    /** The second step with a passkey instead of a code. */
    verifyWithPasskey: async (): Promise<Result<{ user: User }>> => {
      const opts = await call<{ options: unknown }>("POST", "/two-factor/passkey/options", {});
      if (opts.error) return finishSecondStep(opts);
      const c = await ceremony({ kind: "get", options: opts.data.options });
      if (!c.ok) return { data: null, error: c.error };
      return finishSecondStep(await call("POST", "/two-factor/passkey/verify", { credential: c.credential }));
    },
    /** Replaces the backup codes. The old ones stop working. */
    newBackupCodes: () => call<{ backupCodes: string[] }>("POST", "/two-factor/backup-codes", {}),
    status: () => call<{ enabled: boolean; backupCodesLeft?: number }>("GET", "/two-factor"),
  };

  const password = {
    /** Emails a reset link to `redirectTo`, a page on your site that reads `?token=`. */
    forgot: (email: string, input: { redirectTo?: string } = {}) =>
      call<{ status: "sent" }>("POST", "/request-password-reset", { email, ...input }),
    reset: (token: string, newPassword: string) =>
      call<{ status: "password_reset" }>("POST", "/reset-password", { token, newPassword }),
  };

  const email = {
    /** The token from the link in the confirmation email (`?token=` on your page). */
    verify: (token: string) => call<{ status: "verified" }>("GET", `/verify-email?token=${encodeURIComponent(token)}`),
    /** Emails the confirmation link again. */
    sendVerification: (address: string, input: { callbackURL?: string } = {}) =>
      call<{ status: "sent" }>("POST", "/send-verification-email", { email: address, ...input }),
    /** Sends a code to the new address. Nothing changes until `confirmChange`. */
    change: (newEmail: string) => call<{ status: "sent" }>("POST", "/email/change", { newEmail }),
    /** The code from the new address. The old address is told and other devices are signed out. */
    confirmChange: (code: string) => call<{ status: "changed"; user: User }>("POST", "/email/change/confirm", { code }),
  };

  return {
    signUp,
    signIn,
    /** The signed-in person and their session, or `{ user: null, session: null }`. */
    session: async (): Promise<Result<{ user: User | null; session: AuthSession | null }>> => call("GET", "/session"),
    signOut: () => call<{ status: "signed_out" }>("POST", "/sign-out", {}),
    passkey,
    twoStep,
    password,
    email,
    /** Proves the person is there before a sensitive action: their password, or a code from the app. Lasts a few minutes. */
    stepUp: (input: { password: string } | { code: string } | { backupCode: string }) =>
      call<{ status: "verified"; stepUpExpiresAt: number }>("POST", "/step-up", input),
  };
}
