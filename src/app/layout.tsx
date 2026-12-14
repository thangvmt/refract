import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Refract — Verifiable Primary-Source Proof Engine on Bittensor",
  description:
    "Fail-closed primary-source verification engine for crypto listing, delisting, and regulatory announcement screenshots.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
