// The built-in email design: plain HTML with inline styles (email programs
// ignore everything else), made from the same text the plain version has, so
// the two never say different things. It uses your app's name and, when you
// give one, your logo. Replace any email, by kind, with `email.templates`.
import type { EmailMessage } from "./plugins/mail.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What each email is about, for its heading. A kind that is not here gets its subject. */
const headings: Record<string, string> = {
  "verify-email": "Confirm your email",
  "verify-email-otp": "Confirm your email",
  "sign-in-otp": "Your sign-in code",
  "email-change-otp": "Confirm your new email",
  "magic-link": "Your sign-in link",
  "password-reset": "Choose a new password",
  "existing-account": "You already have an account",
  "email-changed": "Your email was changed",
  "security-notice": "A change to your account",
};

const buttons: Record<string, string> = {
  "verify-email": "Confirm email",
  "magic-link": "Sign in",
  "password-reset": "Choose a new password",
};

const noticeHeadings: Record<string, string> = {
  two_factor_enabled: "Two-step verification is on",
  two_factor_disabled: "Two-step verification is off",
  passkey_added: "A passkey was added",
  backup_codes_replaced: "New backup codes",
  account_linked: "An account was connected",
  account_unlinked: "An account was disconnected",
};

function linkify(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#111111">${u}</a>`);
}

/** Only an address a browser can load is used as a logo. */
export function safeLogo(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export interface Brand { appName: string; logo?: string }

/** The HTML version of a message. */
export function renderHtml(m: Pick<EmailMessage, "kind" | "subject" | "text" | "data">, brand: Brand): string {
  const data = m.data ?? {};
  const heading = (m.kind === "security-notice" && noticeHeadings[data.event ?? ""]) || headings[m.kind] || m.subject;
  const parts: string[] = [];
  for (const block of m.text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)) {
    if (data.otp && block === data.otp) {
      parts.push(`<p style="margin:24px 0;font:600 32px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:6px;color:#111111">${esc(block)}</p>`);
    } else if (data.url && block === data.url) {
      const label = buttons[m.kind] ?? "Open the link";
      parts.push(`<p style="margin:24px 0"><a href="${esc(block)}" style="display:inline-block;padding:12px 20px;background:#111111;color:#ffffff;text-decoration:none;font:600 15px/1.2 system-ui,sans-serif">${esc(label)}</a></p>`,
        `<p style="margin:0 0 16px;font-size:13px;color:#555555">Or copy this address into your browser:<br>${linkify(esc(block))}</p>`);
    } else {
      parts.push(`<p style="margin:0 0 16px">${linkify(esc(block)).replace(/\n/g, "<br>")}</p>`);
    }
  }
  const logo = safeLogo(brand.logo);
  const top = logo
    ? `<img src="${esc(logo)}" alt="${esc(brand.appName)}" height="32" style="display:block;height:32px;width:auto;margin:0 0 24px">`
    : `<p style="margin:0 0 24px;font:600 15px/1.2 system-ui,sans-serif;color:#111111">${esc(brand.appName)}</p>`;
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff"><div style="max-width:480px;margin:0 auto;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#222222">${top}<h1 style="margin:0 0 16px;font:600 22px/1.3 system-ui,sans-serif;color:#111111">${esc(heading)}</h1>${parts.join("")}</div></body></html>`;
}
