import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export type Quote = {
  symbol: string;
  resolvedSymbol?: string;
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  currency: string | null;
  shortName: string | null;
  marketTime: number | null;
  error?: string;
};

// Simple in-memory cache to avoid hammering the quote provider.
type CacheEntry = { quote: Quote; ts: number };
const globalCache = globalThis as typeof globalThis & {
  __quoteCache?: Map<string, CacheEntry>;
};
const cache = (globalCache.__quoteCache ??= new Map<string, CacheEntry>());
const CACHE_TTL_MS = 45_000;

async function fetchYahooQuote(symbol: string): Promise<Quote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?interval=1d&range=1d`;

  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Quote provider returned ${res.status}`);
  }

  const data = await res.json();
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number") {
    throw new Error("No price data");
  }

  const price: number = meta.regularMarketPrice;
  const prev: number | null =
    typeof meta.chartPreviousClose === "number"
      ? meta.chartPreviousClose
      : typeof meta.previousClose === "number"
        ? meta.previousClose
        : null;

  return {
    symbol: symbol.toUpperCase(),
    price,
    previousClose: prev,
    change: prev !== null ? price - prev : null,
    changePercent: prev !== null && prev !== 0 ? ((price - prev) / prev) * 100 : null,
    currency: typeof meta.currency === "string" ? meta.currency : null,
    shortName:
      typeof meta.shortName === "string"
        ? meta.shortName
        : typeof meta.longName === "string"
          ? meta.longName
          : null,
    marketTime:
      typeof meta.regularMarketTime === "number" ? meta.regularMarketTime : null,
  };
}

async function getQuote(symbol: string): Promise<Quote> {
  const key = symbol.toUpperCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.quote;
  }

  // Candidate resolution order: try the symbol as-is first. If it has no
  // exchange suffix (and isn't an FX/crypto pair), fall back to Indian
  // exchanges — NSE (.NS) then BSE (.BO). This lets users type "RELIANCE"
  // or "TCS" and still get NSE prices, while "AAPL" resolves normally.
  const candidates = [key];
  if (!key.includes(".") && !key.includes("=") && !key.includes("-")) {
    candidates.push(`${key}.NS`, `${key}.BO`);
  }

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const fetched = await fetchYahooQuote(candidate);
      const quote: Quote = {
        ...fetched,
        symbol: key,
        resolvedSymbol: candidate,
      };
      cache.set(key, { quote, ts: Date.now() });
      return quote;
    } catch (err) {
      lastError = err;
    }
  }

  // Serve stale cache if available.
  if (hit) return hit.quote;
  return {
    symbol: key,
    price: null,
    previousClose: null,
    change: null,
    changePercent: null,
    currency: null,
    shortName: null,
    marketTime: null,
    error:
      lastError instanceof Error ? lastError.message : "Failed to fetch quote",
  };
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("symbols") ?? "";
  const symbols = Array.from(
    new Set(
      raw
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0 && s.length <= 20)
    )
  ).slice(0, 50);

  if (symbols.length === 0) {
    return NextResponse.json({ quotes: {} });
  }

  const results = await Promise.all(symbols.map((s) => getQuote(s)));
  const quotes: Record<string, Quote> = {};
  for (const q of results) quotes[q.symbol] = q;

  return NextResponse.json({ quotes, fetchedAt: Date.now() });
}
