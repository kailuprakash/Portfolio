export type MarketQuote = {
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

type CacheEntry = { quote: MarketQuote; ts: number };
const globalCache = globalThis as typeof globalThis & {
  __quoteCache?: Map<string, CacheEntry>;
};
const cache = (globalCache.__quoteCache ??= new Map<string, CacheEntry>());
const CACHE_TTL_MS = 45_000;

async function fetchYahooQuote(symbol: string): Promise<MarketQuote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?interval=1d&range=1d`;
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Quote provider returned ${response.status}`);

  const data = await response.json();
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number") {
    throw new Error("No price data");
  }

  const price: number = meta.regularMarketPrice;
  const previousClose: number | null =
    typeof meta.chartPreviousClose === "number"
      ? meta.chartPreviousClose
      : typeof meta.previousClose === "number"
        ? meta.previousClose
        : null;

  return {
    symbol: symbol.toUpperCase(),
    price,
    previousClose,
    change: previousClose !== null ? price - previousClose : null,
    changePercent:
      previousClose !== null && previousClose !== 0
        ? ((price - previousClose) / previousClose) * 100
        : null,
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

export async function getMarketQuote(symbol: string): Promise<MarketQuote> {
  const key = symbol.trim().toUpperCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.quote;

  const candidates = [key];
  if (!key.includes(".") && !key.includes("=") && !key.includes("-")) {
    candidates.push(`${key}.NS`, `${key}.BO`);
  }

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const fetched = await fetchYahooQuote(candidate);
      const quote: MarketQuote = {
        ...fetched,
        symbol: key,
        resolvedSymbol: candidate,
      };
      cache.set(key, { quote, ts: Date.now() });
      return quote;
    } catch (error) {
      lastError = error;
    }
  }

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

export async function getMarketQuotes(
  symbols: string[]
): Promise<Record<string, MarketQuote>> {
  const normalized = Array.from(
    new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))
  ).slice(0, 100);
  const results = await Promise.all(normalized.map(getMarketQuote));
  return Object.fromEntries(results.map((quote) => [quote.symbol, quote]));
}
