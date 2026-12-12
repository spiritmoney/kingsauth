// Payment providers. The service asks a provider to take a payment and
// hears back through a webhook; it never sees card or bank details. The
// adapters here are stubs: they make a checkout address and accept a
// webhook signed with a shared secret. Real adapters implement the same
// interface and need the provider's own keys, which are not in this repo.

import { createHmac, timingSafeEqual } from "node:crypto";

export type Currency = "usd" | "ngn" | "espees";

export interface Checkout { providerRef: string; url: string }
export interface PaymentEvent { providerRef: string; status: "paid" | "failed" }

export interface PaymentProvider {
  readonly id: Currency;
  /** Smallest unit of the currency: cents, kobo, or 1/100 of an Espees. */
  readonly currency: Currency;
  createCheckout(input: { paymentId: string; amountMinor: number; description: string }): Promise<Checkout>;
  /** Checks a webhook and says what it means, or null when it is not from the provider. */
  parseWebhook(headers: Headers, body: string): PaymentEvent | null;
}

/** The stub's webhook signature: hex HMAC-SHA256 of the body with the shared secret. */
export function stubSignature(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function stubProvider(id: Currency, webhookSecret: string): PaymentProvider {
  return {
    id, currency: id,
    async createCheckout({ paymentId }) {
      // No real address: a real adapter returns the provider's hosted page.
      return { providerRef: `${id}_${paymentId}`, url: `stub://${id}/checkout/${paymentId}` };
    },
    parseWebhook(headers, body) {
      const given = headers.get("x-stub-signature") ?? "";
      const want = stubSignature(webhookSecret, body);
      if (given.length !== want.length || !timingSafeEqual(Buffer.from(given), Buffer.from(want))) return null;
      try {
        const e = JSON.parse(body);
        if (typeof e.providerRef !== "string" || (e.status !== "paid" && e.status !== "failed")) return null;
        return { providerRef: e.providerRef, status: e.status };
      } catch { return null; }
    },
  };
}

/**
 * The price is the same for everyone: US$29 a month and US$0.005 a
 * transaction beyond the first 1,000. Other currencies are that price at
 * the rate the operator sets (units of that currency per US dollar), shown
 * in the checkout.
 */
export function toMinor(usdCents: number, currency: Currency, rates: Record<Exclude<Currency, "usd">, number>): number {
  if (currency === "usd") return usdCents;
  return Math.ceil((usdCents / 100) * rates[currency] * 100);
}
