import type { Metadata, Viewport } from "next";
import { TopBar } from "../components/TopBar.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "KingsAuth docs", template: "%s | KingsAuth docs" },
  description: "KingsAuth documentation",
  icons: {
    icon: [
      { url: "/ds/logos/kingsauth-mark-white.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/ds/logos/kingsauth-mark-black.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
    ],
  },
  alternates: { types: { "text/markdown": "/README.md" } },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Dark is the default. The saved choice is applied before the page paints, so
// there is no flash of the wrong theme.
const theme = `(()=>{let t=null;try{t=localStorage.getItem("ka-theme")}catch(e){}document.documentElement.dataset.theme=t==="light"?"light":"dark"})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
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
        <a className="skip" href="#content">Skip to the page</a>
        <TopBar />
        {children}
      </body>
    </html>
  );
}
