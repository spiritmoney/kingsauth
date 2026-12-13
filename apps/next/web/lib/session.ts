// Who is signed in, for the server-rendered layout.
import { cookies } from "next/headers";
import { getRuntime } from "./auth.ts";
import { demoUser } from "./demo.ts";
import { demoOn, missingSettings } from "./env.ts";

export interface Person { id: string; email: string; name: string }

export async function currentPerson(): Promise<Person | null> {
  try {
    const jar = await cookies();
    if (demoOn()) return jar.get("ka-demo")?.value === "1" ? demoUser : null;
    if (missingSettings().length) return null;
    const { auth } = await getRuntime();
    const { user } = await auth.getSession(new Headers({ cookie: jar.toString() }));
    return user ? { id: String(user.id), email: typeof user.email === "string" ? user.email : "", name: String(user.name ?? "") } : null;
  } catch (error) {
    console.error("[dashboard] could not read the session:", error instanceof Error ? error.message : error);
    return null;
  }
}
