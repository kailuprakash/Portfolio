import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export type SearchHit = {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
};

type CacheEntry = { hits: SearchHit[]; ts: number };
const globalCache = globalThis as typeof globalThis & {
  __symbolSearchCache?: Map<string, CacheEntry>;
};
const cache = (globalCache.__symbolSearchCache ??= new Map<string, CacheEntry>());
const TTL_MS = 5 * 60_000;

/** Friendly exchange label from Yahoo's raw exchange code / suffix. */
function exchangeLabel(symbol: string, exchDisp?: string): string {
  const s = symbol.toUpperCase();
  if (s.endsWith(".NS")) return "NSE";
  if (s.endsWith(".BO")) return "BSE";
  return exchDisp || "";
}

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  // "USD" = US listings only, "INR" = Indian listings only, empty = all.
  const market = (req.nextUrl.searchParams.get("market") ?? "").toUpperCase();

  if (q.length < 1) return NextResponse.json({ hits: [] });

  const key = `${market}:${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL_MS) {
    return NextResponse.json({ hits: hit.hits });
  }

  try {
    const url =
      `https://query1.finance.yahoo.com/v1/finance/search` +
      `?q=${encodeURIComponent(q)}&quotesCount=25&newsCount=0&listsCount=0`;

    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Search provider returned ${res.status}`);

    const data = await res.json();
    const raw: unknown[] = Array.isArray(data?.quotes) ? data.quotes : [];

    let hits: SearchHit[] = raw
      .map((r) => {
        const o = r as Record<string, unknown>;
        const symbol = typeof o.symbol === "string" ? o.symbol : "";
        if (!symbol) return null;
        const name =
          (typeof o.shortname === "string" && o.shortname) ||
          (typeof o.longname === "string" && o.longname) ||
          "";
        return {
          symbol,
          name,
          exchange: exchangeLabel(
            symbol,
            typeof o.exchDisp === "string" ? o.exchDisp : undefined
          ),
          type:
            typeof o.quoteType === "string" ? o.quoteType.toUpperCase() : "",
        } as SearchHit;
      })
      .filter((h): h is SearchHit => !!h)
      // Only tradable instruments.
      .filter((h) => ["EQUITY", "ETF", "MUTUALFUND", "INDEX"].includes(h.type));

    // Restrict to the sheet's market so the India tab never offers US ADRs.
    if (market === "INR") {
      hits = hits.filter(
        (h) => h.symbol.endsWith(".NS") || h.symbol.endsWith(".BO")
      );
    } else if (market === "USD") {
      hits = hits.filter((h) => !h.symbol.includes("."));
    }

    // NSE before BSE for Indian results; keep provider relevance otherwise.
    if (market === "INR") {
      hits.sort((a, b) => {
        const an = a.symbol.endsWith(".NS") ? 0 : 1;
        const bn = b.symbol.endsWith(".NS") ? 0 : 1;
        return an - bn;
      });
    }

    hits = hits.slice(0, 10);
    cache.set(key, { hits, ts: Date.now() });
    return NextResponse.json({ hits });
  } catch (err) {
    console.error("GET /api/search failed", err);
    if (hit) return NextResponse.json({ hits: hit.hits });
    return NextResponse.json({ hits: [] });
  }
}
