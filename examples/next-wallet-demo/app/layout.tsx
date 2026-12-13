import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KingsAuth wallet demo",
  description: "Sign in, make a wallet on a test network, fund it from a faucet, send, and recover it on a new device.",
  icons: { icon: [{ url: "/ds/logos/kingsauth-mark-white.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" }, { url: "/ds/logos/kingsauth-mark-black.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" }] },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

// Dark is the default. The saved choice is applied before the page paints.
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
      </head>
      <body>{children}</body>
    </html>
  );
}
