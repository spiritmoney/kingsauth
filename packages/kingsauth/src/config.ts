// The settings people write (email, passkeys, twoStep, and the older
// emailAndPassword, emailOTP, magicLink, passkey, twoFactor) turned into what
// the engine reads, with the mistakes that can be judged without asking
// anyone. Older keys keep working and name their replacement once.
import type { KingsAuthConfig } from "./index.ts";
import type { Mailer } from "./plugins/mail.ts";
import { consoleMailer } from "./plugins/mail.ts";
import type { Failure } from "./cli/wallet-checks.ts";

export interface Resolved {
  emailPassword: boolean;
  mailer?: Mailer;
  from?: string;
  appName?: string;
  logo?: string;
  emailVerification: { sendOnSignUp?: boolean; required?: boolean };
  emailOTP: { enabled: boolean; disableSignUp?: boolean; expiresInSeconds?: number; attempts?: number };
  magicLink: { enabled: boolean; disableSignUp?: boolean; expiresInSeconds?: number };
  passkey: { enabled: boolean; rpId?: string; rpName?: string; userVerification?: "required" | "preferred" };
  twoFactor: { enabled: boolean; issuer?: string; page?: string };
  /** Older keys that were used, each with what replaces it. */
  deprecated: string[];
  /** Judged without asking anyone; a non-empty list stops start-up. */
  failures: Failure[];
  /** Printed once, never stops start-up. */
  warnings: string[];
  /** The mailer is the built-in console one because none was given (development only). */
  consoleFallback: boolean;
}

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Is `domain` the host or a parent domain of it, such as example.com for app.example.com? */
export function domainCovers(domain: string, host: string): boolean {
  const d = domain.toLowerCase().replace(/\.$/, "");
  const h = host.toLowerCase();
  return d === h || (d.includes(".") && h.endsWith("." + d));
}

export function resolveConfig(config: KingsAuthConfig, production = process.env.NODE_ENV === "production"): Resolved {
  const deprecated: string[] = [];
  const failures: Failure[] = [];
  const warnings: string[] = [];
  const email = config.email ?? {};

  const old = (key: string, replacement: string) => deprecated.push(`${key} is the older way to write this. Use ${replacement}.`);

  // Password sign-in is on unless turned off.
  let emailPassword = true;
  if (config.emailAndPassword !== undefined) {
    old("emailAndPassword", "email.password (true or false; on by default)");
    emailPassword = !!config.emailAndPassword.enabled;
  }
  if (email.password !== undefined) emailPassword = !!email.password;

  let sendOnSignUp: boolean | undefined;
  let required: boolean | undefined;
  if (config.emailVerification) {
    old("emailVerification", 'email.verifyOnSignUp (true, or "required" to also block sign-in until verified)');
    sendOnSignUp = config.emailVerification.sendOnSignUp;
    required = config.emailVerification.required;
  }
  if (email.verifyOnSignUp !== undefined) {
    sendOnSignUp = !!email.verifyOnSignUp;
    required = email.verifyOnSignUp === "required";
  }

  let codes: Resolved["emailOTP"] = { enabled: false };
  if (config.emailOTP) {
    old("emailOTP", "email.codes");
    codes = { ...config.emailOTP };
  }
  if (email.codes !== undefined) {
    const c: any = isObject(email.codes) ? email.codes : { enabled: !!email.codes };
    codes = { enabled: c.enabled ?? true, disableSignUp: c.signUp === false, expiresInSeconds: c.expiresInSeconds, attempts: c.attempts };
  }
  let links: Resolved["magicLink"] = { enabled: false };
  if (config.magicLink) {
    old("magicLink", "email.links");
    links = { ...config.magicLink };
  }
  if (email.links !== undefined) {
    const l: any = isObject(email.links) ? email.links : { enabled: !!email.links };
    links = { enabled: l.enabled ?? true, disableSignUp: l.signUp === false, expiresInSeconds: l.expiresInSeconds };
  }

  const host = (() => { try { return new URL(config.baseURL).hostname; } catch { return ""; } })();
  let passkey: Resolved["passkey"] = { enabled: false };
  if (config.passkey) {
    old("passkey", "passkeys: { domain, appName }");
    passkey = { ...config.passkey };
  }
  if (config.passkeys) {
    const p = config.passkeys;
    const domain = typeof p.domain === "string" ? p.domain.trim() : "";
    passkey = { enabled: p.enabled ?? true, rpId: domain || undefined, rpName: p.appName ?? email.appName, userVerification: p.userVerification };
    if (passkey.enabled) {
      if (!domain) {
        failures.push({ message: "passkeys.domain is missing.", fix: `Add domain: "${host || "example.com"}" (your site's host) to passkeys in auth.ts.` });
      } else if (host && !domainCovers(domain, host)) {
        const message = `passkeys.domain is "${domain}" but baseURL's host is "${host}".`;
        const fix = `Set domain to "${host}" (or a parent domain of it). A passkey only works on the domain it was made for.`;
        if (production) failures.push({ message, fix });
        else warnings.push(`${message} ${fix} Passkeys will not work in the browser until they match.`);
      }
    }
  }

  let twoFactor: Resolved["twoFactor"] = { enabled: false };
  if (config.twoFactor) {
    old("twoFactor", "twoStep: { appName }");
    twoFactor = { ...config.twoFactor };
  }
  if (config.twoStep) {
    twoFactor = { enabled: config.twoStep.enabled ?? true, issuer: config.twoStep.appName ?? email.appName, page: config.twoStep.page };
  }

  // Mail. The sender and the provider are written in auth.ts; a mailer
  // given the older way (email.mailer) carries its own sender.
  let mailer: Mailer | undefined = email.provider;
  if (email.mailer) {
    old("email.mailer", "email.provider, and put the sender in email.from");
    mailer ??= email.mailer;
  }
  const from = typeof email.from === "string" && email.from.trim() ? email.from.trim() : undefined;
  const sendsMail = !!(sendOnSignUp || codes.enabled || links.enabled || config.admin?.enabled || config.organizations?.enabled);
  let consoleFallback = false;
  if (mailer?.name === "console" && production && !email.mailer) {
    failures.push({ message: "email.provider is the console mailer, which only prints emails.", fix: "Use resend(...) or smtp(...) in production: run `npx kingsauth add email --provider resend`." });
  } else if (!mailer && sendsMail) {
    if (production) {
      failures.push({ message: "email.provider is missing, and something in auth.ts sends email.", fix: "Run `npx kingsauth add email --provider resend` (or smtp)." });
    } else {
      mailer = consoleMailer();
      consoleFallback = true;
      warnings.push("Emails are printed here, not sent: email.provider is not set. Run `npx kingsauth add email --provider resend` before you deploy.");
    }
  }
  if (mailer && !email.mailer && mailer.name !== "console" && !from) {
    if (production || sendsMail || email.provider) {
      failures.push({ message: "email.from is missing.", fix: 'Add from: process.env.MAIL_FROM to email in auth.ts (for example "Your App <hello@your-domain.com>").' });
    }
  }
  if (mailer && mailer.name === "console" && production && email.mailer) {
    warnings.push("The console mailer only prints emails. Use resend(...) or smtp(...) in production.");
  }

  return {
    emailPassword, mailer, from, appName: email.appName, logo: email.logoURL,
    emailVerification: { sendOnSignUp, required },
    emailOTP: codes, magicLink: links, passkey, twoFactor,
    deprecated, failures, warnings, consoleFallback,
  };
}
