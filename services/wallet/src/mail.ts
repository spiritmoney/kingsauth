// The service brings no mail server: give it a Mailer. The console mailer
// prints sign-in codes, for local use only.
export interface Mailer { send(to: string, subject: string, text: string): Promise<void> }

export const consoleMailer: Mailer = {
  async send(to, subject, text) { console.log(`[mail] to ${to}: ${subject}\n${text}`); },
};

/** Sends through any HTTPS mail API that takes a JSON POST (Resend, Postmark, ...): url, bearer token and the `from` address. */
export function httpMailer(opts: { url: string; token: string; from: string; fetch?: typeof fetch }): Mailer {
  const f = opts.fetch ?? fetch;
  return {
    async send(to, subject, text) {
      const res = await f(opts.url, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${opts.token}` },
        body: JSON.stringify({ from: opts.from, to: [to], subject, text }),
      });
      if (!res.ok) throw new Error(`the mail service answered ${res.status}`);
    },
  };
}
