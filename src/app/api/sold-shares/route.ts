import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { soldShares } from "@/db/schema";

export const dynamic = "force-dynamic";

function cleanCurrency(value: unknown, symbol: string): "USD" | "INR" {
  if (value === "INR" || value === "USD") return value;
  const upper = symbol.toUpperCase();
  return upper.endsWith(".NS") || upper.endsWith(".BO") ? "INR" : "USD";
}

export async function GET() {
  try {
    const rows = await db
      .select()
      .from(soldShares)
      .orderBy(desc(soldShares.sellDate), desc(soldShares.id));
    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/sold-shares failed", error);
    return NextResponse.json(
      { error: "Failed to load sold shares" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const symbol =
      typeof body.symbol === "string" ? body.symbol.trim().toUpperCase() : "";
    const [row] = await db
      .insert(soldShares)
      .values({
        symbol,
        name: typeof body.name === "string" ? body.name : "",
        quantity: String(body.quantity ?? 0),
        buyPrice: String(body.buyPrice ?? 0),
        buyDate: body.buyDate ? String(body.buyDate) : null,
        sellPrice: String(body.sellPrice ?? 0),
        sellDate: body.sellDate ? String(body.sellDate) : null,
        currency: cleanCurrency(body.currency, symbol),
        notes: typeof body.notes === "string" ? body.notes : "",
      })
      .returning();
    return NextResponse.json(row, { status: 201 });
  } catch (error) {
    console.error("POST /api/sold-shares failed", error);
    return NextResponse.json(
      { error: "Failed to create sold share" },
      { status: 500 }
    );
  }
}
