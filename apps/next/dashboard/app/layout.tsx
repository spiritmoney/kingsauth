import type { Metadata, Viewport } from "next";
import { Shell } from "@/components/Shell";
import { publicConfig } from "@/lib/env";
import { currentPerson } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "KingsAuth dashboard",
  description: "Projects, keys, usage and plans for what KingsAuth hosts.",
  icons: {
    icon: [
      { url: "/ds/logos/kingsauth-mark-white.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/ds/logos/kingsauth-mark-black.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
    ],
  },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// The settings and the signed-in person are read for every request, never
// when the app is built.
export const dynamic = "force-dynamic";

// Dark is the default. The saved choice is applied before the page paints, so
// there is no flash of the wrong theme.
const theme = `(()=>{let t=null;try{t=localStorage.getItem("ka-theme")}catch(e){}document.documentElement.dataset.theme=t==="light"?"light":"dark"})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const config = publicConfig();
  const me = config.demo || config.missing.length === 0 ? await currentPerson() : null;
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: theme }} />
        <link rel="stylesheet" href="/ds/tokens.css" />
        <link rel="stylesheet" href="/ds/components.css" />
        <link rel="preload" href="/ds/fonts/Inter-Latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/ds/fonts/JetBrainsMono-Latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>
        <Shell config={config} initialMe={me}>{children}</Shell>
        <noscript><main><p>The dashboard needs JavaScript.</p></main></noscript>
      </body>
    </html>
  );
}
