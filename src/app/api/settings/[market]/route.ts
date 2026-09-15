import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sheetSettings } from "@/db/schema";
import { normaliseConfig } from "@/lib/columns";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ market: string }> };

function marketOf(raw: string): "USD" | "INR" | null {
  const m = raw.toUpperCase();
  return m === "USD" || m === "INR" ? m : null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { market: raw } = await params;
    const market = marketOf(raw);
    if (!market)
      return NextResponse.json({ error: "Invalid market" }, { status: 400 });

    const [row] = await db
      .select()
      .from(sheetSettings)
      .where(eq(sheetSettings.market, market));

    return NextResponse.json(normaliseConfig(row?.config));
  } catch (err) {
    console.error("GET /api/settings/[market] failed", err);
    return NextResponse.json({ error: "Failed to load settings" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { market: raw } = await params;
    const market = marketOf(raw);
    if (!market)
      return NextResponse.json({ error: "Invalid market" }, { status: 400 });

    const body = await req.json().catch(() => ({}));
    const config = normaliseConfig(body);

    await db
      .insert(sheetSettings)
      .values({ market, config })
      .onConflictDoUpdate({
        target: sheetSettings.market,
        set: { config, updatedAt: new Date() },
      });

    return NextResponse.json(config);
  } catch (err) {
    console.error("PUT /api/settings/[market] failed", err);
    return NextResponse.json({ error: "Failed to save settings" }, { status: 500 });
  }
}
