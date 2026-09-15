import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { holdings, soldShares } from "@/db/schema";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const holdingId = Number(id);
    if (!Number.isInteger(holdingId)) {
      return NextResponse.json({ error: "Invalid holding id" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const sellQuantity = Number(body.quantity);
    const sellPrice = Number(body.sellPrice);
    const sellDate = body.sellDate ? String(body.sellDate) : null;

    if (!Number.isFinite(sellQuantity) || sellQuantity <= 0) {
      return NextResponse.json(
        { error: "Sale quantity must be greater than zero" },
        { status: 400 }
      );
    }
    if (!Number.isFinite(sellPrice) || sellPrice < 0) {
      return NextResponse.json(
        { error: "Sell price must be zero or greater" },
        { status: 400 }
      );
    }
    if (!sellDate) {
      return NextResponse.json({ error: "Sell date is required" }, { status: 400 });
    }

    const result = await db.transaction(async (tx) => {
      const [holding] = await tx
        .select()
        .from(holdings)
        .where(eq(holdings.id, holdingId))
        .limit(1);
      if (!holding) throw new Error("HOLDING_NOT_FOUND");

      const activeQuantity = Number(holding.quantity);
      if (sellQuantity > activeQuantity) throw new Error("QUANTITY_EXCEEDED");

      const symbol = holding.symbol.toUpperCase();
      const inferredCurrency =
        body.currency === "INR" || body.currency === "USD"
          ? body.currency
          : symbol.endsWith(".NS") || symbol.endsWith(".BO")
            ? "INR"
            : "USD";
      // The active grid can display the live quote name even when the stored
      // Company cell is blank. Accept that displayed name from the client so
      // it is preserved in sale history.
      const companyName =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim()
          : holding.name;

      const [sale] = await tx
        .insert(soldShares)
        .values({
          symbol,
          name: companyName,
          quantity: String(sellQuantity),
          buyPrice: holding.buyPrice,
          buyDate: holding.buyDate,
          sellPrice: String(sellPrice),
          sellDate,
          currency: inferredCurrency,
          notes:
            typeof body.notes === "string"
              ? body.notes
              : holding.notes || "Transferred from active portfolio",
        })
        .returning();

      const remaining = activeQuantity - sellQuantity;
      if (remaining <= 0.0000001) {
        await tx.delete(holdings).where(eq(holdings.id, holdingId));
      } else {
        await tx
          .update(holdings)
          .set({ quantity: String(remaining) })
          .where(eq(holdings.id, holdingId));
      }

      return { sale, remainingQuantity: Math.max(0, remaining) };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "HOLDING_NOT_FOUND") {
      return NextResponse.json({ error: "Holding not found" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "QUANTITY_EXCEEDED") {
      return NextResponse.json(
        { error: "Sale quantity exceeds active quantity" },
        { status: 400 }
      );
    }
    console.error("POST /api/holdings/[id]/sell failed", error);
    return NextResponse.json({ error: "Failed to record sale" }, { status: 500 });
  }
}
