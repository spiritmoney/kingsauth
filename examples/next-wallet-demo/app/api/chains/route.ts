import { enabledChains, envName } from "@/lib/chains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Which networks this demo offers. Only names and public links: never an RPC address.
export function GET() {
  const chains = enabledChains().map((c) => ({ ...c, smart: !!(process.env[envName(c.key, "BUNDLER_URL")] ?? "").trim() }));
  return Response.json({ chains }, { headers: { "cache-control": "no-store" } });
}
