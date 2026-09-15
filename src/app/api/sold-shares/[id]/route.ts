import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { holdings, soldShares } from "@/db/schema";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

type SoldUpdate = Partial<{
  symbol: string;
  name: string;
  quantity: string;
  buyPrice: string;
  buyDate: string | null;
  sellPrice: string;
  sellDate: string | null;
  currency: string;
  notes: string;
}>;

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const updates: SoldUpdate = {};
    if (typeof body.symbol === "string")
      updates.symbol = body.symbol.trim().toUpperCase();
    if (typeof body.name === "string") updates.name = body.name;
    if (body.quantity !== undefined) updates.quantity = String(body.quantity || 0);
    if (body.buyPrice !== undefined) updates.buyPrice = String(body.buyPrice || 0);
    if (body.buyDate !== undefined)
      updates.buyDate = body.buyDate ? String(body.buyDate) : null;
    if (body.sellPrice !== undefined)
      updates.sellPrice = String(body.sellPrice || 0);
    if (body.sellDate !== undefined)
      updates.sellDate = body.sellDate ? String(body.sellDate) : null;
    if (body.currency === "USD" || body.currency === "INR")
      updates.currency = body.currency;
    if (typeof body.notes === "string") updates.notes = body.notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const [row] = await db
      .update(soldShares)
      .set(updates)
      .where(eq(soldShares.id, numericId))
      .returning();
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(row);
  } catch (error) {
    console.error("PATCH /api/sold-shares/[id] failed", error);
    return NextResponse.json(
      { error: "Failed to update sold share" },
      { status: 500 }
    );
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }

    const result = await db.transaction(async (tx) => {
      const [sale] = await tx
        .select()
        .from(soldShares)
        .where(eq(soldShares.id, numericId))
        .limit(1);
      if (!sale) throw new Error("SALE_NOT_FOUND");

      const symbol = sale.symbol.trim().toUpperCase();
      const market = sale.currency === "INR" ? "INDIA" : "US";
      const [active] = await tx
        .select()
        .from(holdings)
        .where(and(eq(holdings.symbol, symbol), eq(holdings.market, market)))
        .limit(1);

      const restoredQuantity = Number(sale.quantity);
      let restoredHolding: typeof holdings.$inferSelect;
      let merged = false;

      if (active) {
        // A partial sale may have left an active position. Restore into that
        // row using a weighted-average cost rather than adding a duplicate.
        const activeQuantity = Number(active.quantity);
        const totalQuantity = activeQuantity + restoredQuantity;
        const weightedBuyPrice =
          totalQuantity > 0
            ? (activeQuantity * Number(active.buyPrice) +
                restoredQuantity * Number(sale.buyPrice)) /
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
            quantity: sale.quantity,
            buyPrice: sale.buyPrice,
            buyDate: sale.buyDate,
            notes: sale.notes,
          })
          .returning();
      }

      await tx.delete(soldShares).where(eq(soldShares.id, numericId));
      return { restoredHolding, merged };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof Error && error.message === "SALE_NOT_FOUND") {
      return NextResponse.json({ error: "Sold share not found" }, { status: 404 });
    }
    console.error("DELETE /api/sold-shares/[id] failed", error);
    return NextResponse.json(
      { error: "Failed to restore share to portfolio" },
      { status: 500 }
    );
  }
}
