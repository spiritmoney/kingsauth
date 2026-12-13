import type { Metadata } from "next";
import { Shell } from "@/components/Shell";
import { publicConfig } from "@/lib/env";
import { currentPerson } from "@/lib/session";
import "../dashboard.css";

export const metadata: Metadata = {
  title: { default: "KingsAuth dashboard", template: "%s · KingsAuth dashboard" },
  description: "Projects, keys, usage and plans for what KingsAuth hosts.",
};

// The settings and the signed-in person are read for every request, never
// when the app is built. Only the dashboard is like this: the landing page and
// the docs are built once and served as files.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const config = publicConfig();
  const me = config.demo || config.missing.length === 0 ? await currentPerson() : null;
  return <Shell config={config} initialMe={me}>{children}</Shell>;
}
