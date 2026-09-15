import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sales } from "@/db/schema";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const numId = Number(id);
    if (!Number.isInteger(numId)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }
    const body = await req.json().catch(() => ({}));

    const updates: Record<string, string | null> = {};
    if (typeof body.symbol === "string") updates.symbol = body.symbol.toUpperCase();
    if (typeof body.name === "string") updates.name = body.name;
    if (body.quantity !== undefined) updates.quantity = String(body.quantity || 0);
    if (body.buyPrice !== undefined) updates.buyPrice = String(body.buyPrice || 0);
    if (body.sellPrice !== undefined) updates.sellPrice = String(body.sellPrice || 0);
    if (typeof body.currency === "string")
      updates.currency = body.currency.toUpperCase();
    if (body.buyDate !== undefined)
      updates.buyDate = body.buyDate ? String(body.buyDate) : null;
    if (body.sellDate !== undefined)
      updates.sellDate = body.sellDate ? String(body.sellDate) : null;
    if (typeof body.notes === "string") updates.notes = body.notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const [row] = await db
      .update(sales)
      .set(updates)
      .where(eq(sales.id, numId))
      .returning();

    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(row);
  } catch (err) {
    console.error("PATCH /api/sales/[id] failed", err);
    return NextResponse.json({ error: "Failed to update sale" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const numId = Number(id);
    if (!Number.isInteger(numId)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }
    const [row] = await db.delete(sales).where(eq(sales.id, numId)).returning();
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/sales/[id] failed", err);
    return NextResponse.json({ error: "Failed to delete sale" }, { status: 500 });
  }
}
