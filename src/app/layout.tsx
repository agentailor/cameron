import type { Metadata } from "next";
import { connection } from "next/server";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "Cameron AI",
  description: "A personal finance agent you own and run yourself.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page rendered per request, so each carries its CSP nonce (docs/REQUEST_HARDENING.md).
  await connection();
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
