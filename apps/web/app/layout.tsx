import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Sidebar } from "@/components/shell/sidebar";
import { WhatsNew } from "@/components/shell/whats-new";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "MetaMagic",
  description: "Posters, collections and overlays for your Plex library",
};

const themeInit = `
try {
  var t = localStorage.getItem("metamagic-theme");
  if (t) document.documentElement.dataset.theme = t;
  if (localStorage.getItem("metamagic-sidebar") === "collapsed") {
    document.documentElement.dataset.sidebar = "collapsed";
  }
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
          <Sidebar />
          <div
            className="transition-[padding-left] duration-300 ease-[var(--ease)]"
            style={{ paddingLeft: "var(--sidebar-w)" }}
          >
            {children}
          </div>
          <WhatsNew />
        </Providers>
      </body>
    </html>
  );
}
