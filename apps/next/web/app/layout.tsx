import type { Metadata, Viewport } from "next";
import { Enhance } from "@/components/Enhance";
import { Announce } from "@/components/site/Announce";
import { SearchProvider } from "@/components/site/SearchProvider";
import { SessionProvider } from "@/components/site/Session";
import { TopBar, type NavGroup } from "@/components/site/TopBar";
import { nav, pages } from "@/lib/content";
import { siteVersion } from "@/lib/version";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.KINGSAUTH_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3110")),
  title: { default: "KingsAuth", template: "%s · KingsAuth" },
  description: "A framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone.",
  icons: {
    icon: [
      { url: "/ds/logos/kingsauth-mark-white.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/ds/logos/kingsauth-mark-black.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
    ],
  },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

// Dark is the default. The saved choice (one for the whole site) is applied
// before the page paints, so there is no flash of the wrong theme.
const theme = `(()=>{let t=null;try{t=localStorage.getItem("ka-theme")}catch(e){}document.documentElement.dataset.theme=t==="light"?"light":"dark"})()`;

// The root layout reads nothing per request, so the landing page and the docs
// are built once, at build time, and served as files.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  const groups: NavGroup[] = nav.map((g) => ({ title: g.name, items: g.pages.map((p) => ({ label: pages.get(p)!.title, href: pages.get(p)!.url, src: p })) }));
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: theme }} />
        <link rel="stylesheet" href="/ds/tokens.css" />
        <link rel="stylesheet" href="/ds/components.css" />
        <link rel="preload" href="/ds/fonts/Inter-Latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/ds/fonts/JetBrainsMono-Latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <noscript><style>{".nav{display:block !important}.menu-button,.search,#theme{display:none}"}</style></noscript>
      </head>
      <body>
        <a className="skip" href="#content">Skip to the content</a>
        <SessionProvider>
          <SearchProvider>
            <Announce />
            <TopBar groups={groups} version={siteVersion} />
            {children}
          </SearchProvider>
        </SessionProvider>
        <Enhance />
      </body>
    </html>
  );
}
