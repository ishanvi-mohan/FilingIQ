import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FilingIQ — Grounded LLM equity research",
  description:
    "Extracts KPIs, risks, sentiment, and guidance from HK-listed company filings, with every claim grounded to verbatim source text.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
