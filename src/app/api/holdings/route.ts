import { NextRequest, NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { holdings } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db
      .select()
      .from(holdings)
      .orderBy(asc(holdings.sortOrder), asc(holdings.id));
    return NextResponse.json(rows);
  } catch (err) {
    console.error("GET /api/holdings failed", err);
    return NextResponse.json(
      { error: "Failed to load holdings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const [row] = await db
      .insert(holdings)
      .values({
        symbol: typeof body.symbol === "string" ? body.symbol.toUpperCase() : "",
        market: body.market === "INDIA" ? "INDIA" : "US",
        name: typeof body.name === "string" ? body.name : "",
        quantity:
          body.quantity !== undefined && body.quantity !== null
            ? String(body.quantity)
            : "0",
        buyPrice:
          body.buyPrice !== undefined && body.buyPrice !== null
            ? String(body.buyPrice)
            : "0",
        buyDate: body.buyDate ? String(body.buyDate) : null,
        notes: typeof body.notes === "string" ? body.notes : "",
      })
      .returning();
    return NextResponse.json(row, { status: 201 });
  } catch (err) {
    console.error("POST /api/holdings failed", err);
    return NextResponse.json(
      { error: "Failed to create holding" },
      { status: 500 }
    );
  }
}
