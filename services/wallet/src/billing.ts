// Plans and prices. One price for everyone, in US cents.

import type { Store } from "./store.ts";

export const FREE_QUOTA = 1000;                 // wallet transactions a month, per project
export const PRO_MONTHLY_CENTS = 2900;          // US$29 a month per project
export const PRO_INCLUDED = 1000;               // transactions included in Pro
export const PRO_OVERAGE_CENTS_PER_TX = 0.5;    // US$0.005 each beyond the included ones
export const PERIOD_MS = 30 * 24 * 3600 * 1000;
export const PAYMENT_GRACE_MS = 3 * 24 * 3600 * 1000;
export const OVERAGE_UNPAID_MS = 14 * 24 * 3600 * 1000;

export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

export function previousMonth(ms: number): string {
  const d = new Date(ms);
  return monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15));
}

/** What a month's usage costs beyond the plan, in US cents (rounded up). */
export function overageCents(count: number): number {
  return Math.ceil(Math.max(0, count - PRO_INCLUDED) * PRO_OVERAGE_CENTS_PER_TX);
}

export interface Project {
  id: string; developerId: string; name: string; keyHash: string; signingKey: string; keyPrefix: string;
  plan: "free" | "pro"; paidUntil: number; disabled: boolean; cancelAtEnd: boolean; createdAt: number;
  [k: string]: string | number | boolean | null;
}

/** The plan a project is really on at a time: Pro only while paid, plus a short grace. */
export function effectivePlan(p: Project, now: number): "free" | "pro" {
  if (p.plan !== "pro") return "free";
  const grace = p.cancelAtEnd ? 0 : PAYMENT_GRACE_MS;
  return now < p.paidUntil + grace ? "pro" : "free";
}

export async function usageCount(store: Store, projectId: string, month: string): Promise<number> {
  return store.count("usage", { projectId, month });
}
