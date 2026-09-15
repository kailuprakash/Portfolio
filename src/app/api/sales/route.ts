import { NextRequest, NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { sales } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db
      .select()
      .from(sales)
      .orderBy(asc(sales.sortOrder), asc(sales.id));
    return NextResponse.json(rows);
  } catch (err) {
    console.error("GET /api/sales failed", err);
    return NextResponse.json({ error: "Failed to load sales" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const [row] = await db
      .insert(sales)
      .values({
        market:
          String(body.market ?? body.currency ?? "").toUpperCase() === "INR"
            ? "INR"
            : "USD",
        symbol: typeof body.symbol === "string" ? body.symbol.toUpperCase() : "",
        name: typeof body.name === "string" ? body.name : "",
        quantity:
          body.quantity !== undefined && body.quantity !== null
            ? String(body.quantity)
            : "0",
        buyPrice:
          body.buyPrice !== undefined && body.buyPrice !== null
            ? String(body.buyPrice)
            : "0",
        sellPrice:
          body.sellPrice !== undefined && body.sellPrice !== null
            ? String(body.sellPrice)
            : "0",
        currency:
          typeof body.currency === "string" && body.currency
            ? body.currency.toUpperCase()
            : "USD",
        buyDate: body.buyDate ? String(body.buyDate) : null,
        sellDate: body.sellDate ? String(body.sellDate) : null,
        notes: typeof body.notes === "string" ? body.notes : "",
      })
      .returning();
    return NextResponse.json(row, { status: 201 });
  } catch (err) {
    console.error("POST /api/sales failed", err);
    return NextResponse.json({ error: "Failed to create sale" }, { status: 500 });
  }
}
