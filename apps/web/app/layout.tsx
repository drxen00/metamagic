import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { PerServer, Providers } from "./providers";
import { AppBar } from "@/components/shell/app-bar";
import { WhatsNew } from "@/components/shell/whats-new";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "MetaMagic",
  description: "Posters, collections and overlays for Plex and Jellyfin",
};

const themeInit = `
try {
  var t = localStorage.getItem("metamagic-theme");
  if (t) document.documentElement.dataset.theme = t;
  var s = localStorage.getItem("metamagic-server");
  if (s) document.documentElement.dataset.server = s;
} catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`dark ${sans.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <body>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <Providers>
          <AppBar />
          <div className="mx-auto max-w-[1600px] pb-12">
            <PerServer>{children}</PerServer>
          </div>
          <WhatsNew />
        </Providers>
      </body>
    </html>
  );
}
