import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "My Portfolio.xlsx — Live Portfolio Spreadsheet",
  description:
    "Excel-style portfolio manager with live market prices, gain/loss tracking, and CSV export.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
