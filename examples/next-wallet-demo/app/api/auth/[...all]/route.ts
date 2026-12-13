import { getAuth } from "@/lib/auth";

// KingsAuth answers every request under /api/auth: sign-up, sign-in, sessions and wallets.
// It needs the Node.js runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = async (request: Request) => (await getAuth()).handler(request);

export { handle as GET, handle as POST };
