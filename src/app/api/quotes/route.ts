import { NextRequest, NextResponse } from "next/server";
import { getMarketQuotes } from "@/lib/market-quotes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("symbols") ?? "";
  const symbols = Array.from(
    new Set(
      raw
        .split(",")
        .map((symbol) => symbol.trim().toUpperCase())
        .filter((symbol) => symbol.length > 0 && symbol.length <= 20)
    )
  ).slice(0, 50);

  if (symbols.length === 0) {
    return NextResponse.json({ quotes: {} });
  }

  const quotes = await getMarketQuotes(symbols);
  return NextResponse.json({ quotes, fetchedAt: Date.now() });
}
