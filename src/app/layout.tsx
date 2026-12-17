import type { Metadata } from "next";
import { JetBrains_Mono, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";

const schibstedGrotesk = Schibsted_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-refract-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-refract-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Refract | Verifiable Primary-Source Proof Engine on Bittensor",
  description:
    "Fail-closed primary-source verification engine for crypto listing, delisting, and regulatory announcement screenshots plus RFC 6376 DKIM payout proofs.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${schibstedGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#090A0D] font-sans text-[#F3F2EE] antialiased">
        {children}
      </body>
    </html>
  );
}
