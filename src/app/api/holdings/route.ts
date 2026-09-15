import { NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { holdings } from "@/db/schema";

export const dynamic = "force-dynamic";

function marketOf(v: unknown, fallback = "USD"): string {
  const m = String(v ?? "").toUpperCase();
  return m === "INR" || m === "USD" ? m : fallback;
}

export async function GET(req: NextRequest) {
  try {
    const raw = req.nextUrl.searchParams.get("market");
    const rows = raw
      ? await db
          .select()
          .from(holdings)
          .where(eq(holdings.market, marketOf(raw)))
          .orderBy(asc(holdings.sortOrder), asc(holdings.id))
      : await db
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
    const symbol =
      typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
    const inferred =
      symbol.endsWith(".NS") || symbol.endsWith(".BO") ? "INR" : "USD";

    const [row] = await db
      .insert(holdings)
      .values({
        market: marketOf(body.market, inferred),
        symbol,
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
        custom:
          body.custom && typeof body.custom === "object" ? body.custom : {},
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
