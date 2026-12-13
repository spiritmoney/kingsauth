// Next.js calls register() when the server starts. It starts KingsAuth then, so a wrong
// setting is reported when `npm run dev` or `npm start` starts, not on the first request.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { getAuth } = await import("./lib/auth.ts");
  try {
    const auth = await getAuth();
    await auth.ready();
  } catch (error) {
    // KingsAuth prints its own reason and fix. A setting the demo checks itself is printed the same way.
    const text = error instanceof Error ? error.message : String(error);
    if (!text.includes("kingsauth can't start")) console.error(`✗ kingsauth can't start\n\n  ${text}`);
  }
}
