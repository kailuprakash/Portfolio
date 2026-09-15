import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { holdings, soldShares } from "@/db/schema";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const saleId = Number(id);
    if (!Number.isInteger(saleId)) {
      return NextResponse.json({ error: "Invalid sale id" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const restoreQuantity = Number(body.quantity);
    if (!Number.isFinite(restoreQuantity) || restoreQuantity <= 0) {
      return NextResponse.json(
        { error: "Restore quantity must be greater than zero" },
        { status: 400 }
      );
    }

    const result = await db.transaction(async (tx) => {
      const [sale] = await tx
        .select()
        .from(soldShares)
        .where(eq(soldShares.id, saleId))
        .limit(1);
      if (!sale) throw new Error("SALE_NOT_FOUND");

      const soldQuantity = Number(sale.quantity);
      if (restoreQuantity > soldQuantity + 0.0000001) {
        throw new Error("QUANTITY_EXCEEDED");
      }

      const symbol = sale.symbol.trim().toUpperCase();
      const market = sale.currency === "INR" ? "INDIA" : "US";
      const [active] = await tx
        .select()
        .from(holdings)
        .where(and(eq(holdings.symbol, symbol), eq(holdings.market, market)))
        .limit(1);

      let restoredHolding: typeof holdings.$inferSelect;
      let merged = false;

      if (active) {
        const activeQuantity = Number(active.quantity);
        const totalQuantity = activeQuantity + restoreQuantity;
        const weightedBuyPrice =
          totalQuantity > 0
            ? (activeQuantity * Number(active.buyPrice) +
                restoreQuantity * Number(sale.buyPrice)) /
              totalQuantity
            : 0;
        const earliestBuyDate =
          active.buyDate && sale.buyDate
            ? active.buyDate < sale.buyDate
              ? active.buyDate
              : sale.buyDate
            : active.buyDate ?? sale.buyDate;

        [restoredHolding] = await tx
          .update(holdings)
          .set({
            name: active.name.trim() || sale.name,
            quantity: String(totalQuantity),
            buyPrice: String(weightedBuyPrice),
            buyDate: earliestBuyDate,
            notes: active.notes.trim() || sale.notes,
          })
          .where(eq(holdings.id, active.id))
          .returning();
        merged = true;
      } else {
        [restoredHolding] = await tx
          .insert(holdings)
          .values({
            symbol,
            market,
            name: sale.name,
            quantity: String(restoreQuantity),
            buyPrice: sale.buyPrice,
            buyDate: sale.buyDate,
            notes: sale.notes,
          })
          .returning();
      }

      const remainingSoldQuantity = Math.max(0, soldQuantity - restoreQuantity);
      if (remainingSoldQuantity <= 0.0000001) {
        await tx.delete(soldShares).where(eq(soldShares.id, saleId));
      } else {
        await tx
          .update(soldShares)
          .set({ quantity: String(remainingSoldQuantity) })
          .where(eq(soldShares.id, saleId));
      }

      return {
        restoredHolding,
        restoredQuantity: restoreQuantity,
        remainingSoldQuantity,
        merged,
      };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof Error && error.message === "SALE_NOT_FOUND") {
      return NextResponse.json({ error: "Sold share not found" }, { status: 404 });
    }
    if (error instanceof Error && error.message === "QUANTITY_EXCEEDED") {
      return NextResponse.json(
        { error: "Restore quantity exceeds the sold quantity" },
        { status: 400 }
      );
    }
    console.error("POST /api/sold-shares/[id]/restore failed", error);
    return NextResponse.json(
      { error: "Failed to restore shares to portfolio" },
      { status: 500 }
    );
  }
}
