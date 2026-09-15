import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { holdings } from "@/db/schema";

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

    const updates: Record<string, string | null | Record<string, string>> = {};
    if (body.custom && typeof body.custom === "object")
      updates.custom = body.custom as Record<string, string>;
    if (typeof body.market === "string") {
      const m = body.market.toUpperCase();
      if (m === "USD" || m === "INR") updates.market = m;
    }
    if (typeof body.symbol === "string") updates.symbol = body.symbol.toUpperCase();
    if (typeof body.name === "string") updates.name = body.name;
    if (body.quantity !== undefined) updates.quantity = String(body.quantity || 0);
    if (body.buyPrice !== undefined) updates.buyPrice = String(body.buyPrice || 0);
    if (body.buyDate !== undefined)
      updates.buyDate = body.buyDate ? String(body.buyDate) : null;
    if (typeof body.notes === "string") updates.notes = body.notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const [row] = await db
      .update(holdings)
      .set(updates)
      .where(eq(holdings.id, numId))
      .returning();

    if (!row) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json(row);
  } catch (err) {
    console.error("PATCH /api/holdings/[id] failed", err);
    return NextResponse.json(
      { error: "Failed to update holding" },
      { status: 500 }
    );
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const numId = Number(id);
    if (!Number.isInteger(numId)) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    }
    const [row] = await db
      .delete(holdings)
      .where(eq(holdings.id, numId))
      .returning();
    if (!row) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/holdings/[id] failed", err);
    return NextResponse.json(
      { error: "Failed to delete holding" },
      { status: 500 }
    );
  }
}
