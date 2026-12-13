import { handleDemo } from "@/lib/demo";
import { handleReal } from "@/lib/dash";
import { demoOn, missingSettings, publicConfig } from "@/lib/env";
import { currentPerson } from "@/lib/session";
import { fail, json } from "@/lib/http";

// The screens' JSON API. It runs on the server only: the wallet service's
// address and token are read here and never sent to the browser.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  try {
    // Who is signed in and how the dashboard is set up: the shared top bar asks this from any page.
    if (request.method === "GET" && path === "/dashboard/api/me") return json(200, { user: await currentPerson(), config: publicConfig() });
    if (demoOn()) return await handleDemo(request, path);
    const missing = missingSettings();
    if (missing.length) return fail(503, "not_set_up", `The dashboard is not set up yet. Missing: ${missing.join(", ")}.`);
    return await handleReal(request, path);
  } catch (error) {
    console.error("[dashboard] error", error instanceof Error ? error.message : error);
    return fail(500, "internal_error", "Something went wrong. Try again.");
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
