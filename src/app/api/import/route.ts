import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { holdings, sales } from "@/db/schema";

export const dynamic = "force-dynamic";

type InHolding = {
  symbol?: unknown;
  name?: unknown;
  quantity?: unknown;
  buyPrice?: unknown;
  buyDate?: unknown;
  notes?: unknown;
};

type InSale = InHolding & {
  sellPrice?: unknown;
  sellDate?: unknown;
  currency?: unknown;
};

const str = (v: unknown, fallback = "") =>
  typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v);
const numStr = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "0"));
  return Number.isFinite(n) ? String(n) : "0";
};
const dateOrNull = (v: unknown) => {
  const s = str(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const inHoldings: InHolding[] = Array.isArray(body.holdings) ? body.holdings : [];
    const inSales: InSale[] = Array.isArray(body.sales) ? body.sales : [];
    const replace = body.mode === "replace";

    if (inHoldings.length === 0 && inSales.length === 0) {
      return NextResponse.json({ error: "Nothing to import" }, { status: 400 });
    }

    if (replace) {
      if (inHoldings.length > 0) await db.delete(holdings);
      if (inSales.length > 0) await db.delete(sales);
    }

    let insertedHoldings: (typeof holdings.$inferSelect)[] = [];
    let insertedSales: (typeof sales.$inferSelect)[] = [];

    if (inHoldings.length > 0) {
      insertedHoldings = await db
        .insert(holdings)
        .values(
          inHoldings.slice(0, 500).map((h) => ({
            symbol: str(h.symbol).toUpperCase().slice(0, 20),
            name: str(h.name).slice(0, 120),
            quantity: numStr(h.quantity),
            buyPrice: numStr(h.buyPrice),
            buyDate: dateOrNull(h.buyDate),
            notes: str(h.notes),
          }))
        )
        .returning();
    }

    if (inSales.length > 0) {
      insertedSales = await db
        .insert(sales)
        .values(
          inSales.slice(0, 500).map((s) => {
            const symbol = str(s.symbol).toUpperCase().slice(0, 20);
            const inferred =
              symbol.endsWith(".NS") || symbol.endsWith(".BO") ? "INR" : "USD";
            return {
              symbol,
              name: str(s.name).slice(0, 120),
              quantity: numStr(s.quantity),
              buyPrice: numStr(s.buyPrice),
              sellPrice: numStr(s.sellPrice),
              currency: (str(s.currency) || inferred).toUpperCase().slice(0, 8),
              buyDate: dateOrNull(s.buyDate),
              sellDate: dateOrNull(s.sellDate),
              notes: str(s.notes),
            };
          })
        )
        .returning();
    }

    return NextResponse.json({
      holdings: insertedHoldings,
      sales: insertedSales,
      counts: {
        holdings: insertedHoldings.length,
        sales: insertedSales.length,
      },
    });
  } catch (err) {
    console.error("POST /api/import failed", err);
    return NextResponse.json({ error: "Import failed" }, { status: 500 });
  }
}
