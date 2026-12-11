import type { Metadata } from "next";
import { headers } from "next/headers";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AssetFlow", template: "%s · AssetFlow" },
  description: "Inventory, custody, and resource bookings in one workspace.",
};

const theme = "try{const t=localStorage.getItem('assetflow-theme');if(t==='system'||t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}";

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-assetflow-nonce") ?? undefined;
  return <html lang="en" suppressHydrationWarning>
    <head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: theme }} /></head>
    <body><a href="#main" tabIndex={0} className="skip-link">Skip to content</a>{children}</body>
  </html>;
}
