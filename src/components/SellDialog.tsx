"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type SellRequest = {
  symbol: string;
  name: string;
  owned: number;
  buyPrice: number;
  currency: string;
  livePrice: number | null;
};

export type SellResult = {
  quantity: number;
  sellPrice: number;
  sellDate: string;
};

const fmtCache = new Map<string, Intl.NumberFormat>();
function money(v: number, ccy: string): string {
  if (!Number.isFinite(v)) return "";
  let f = fmtCache.get(ccy);
  if (!f) {
    try {
      f = new Intl.NumberFormat(ccy === "INR" ? "en-IN" : "en-US", {
        style: "currency",
        currency: ccy,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    } catch {
      f = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    }
    fmtCache.set(ccy, f);
  }
  return f.format(v);
}

function qtyText(v: number): string {
  return v % 1 === 0
    ? v.toLocaleString("en-US")
    : v.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export default function SellDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: SellRequest | null;
  onCancel: () => void;
  onConfirm: (r: SellResult) => void;
}) {
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [date, setDate] = useState("");
  const qtyRef = useRef<HTMLInputElement>(null);

  // Prefill each time the dialog opens for a new holding.
  useEffect(() => {
    if (!request) return;
    setQty(String(request.owned));
    setPrice(request.livePrice !== null ? String(request.livePrice) : "");
    setDate(new Date().toISOString().slice(0, 10));
    const t = setTimeout(() => {
      qtyRef.current?.focus();
      qtyRef.current?.select();
    }, 30);
    return () => clearTimeout(t);
  }, [request]);

  const parsed = useMemo(() => {
    const q = parseFloat(qty.replace(/[^0-9.\-]/g, ""));
    const p = parseFloat(price.replace(/[^0-9.\-]/g, ""));
    return {
      q: Number.isFinite(q) ? q : 0,
      p: Number.isFinite(p) ? p : 0,
    };
  }, [qty, price]);

  const errors = useMemo(() => {
    if (!request) return [] as string[];
    const e: string[] = [];
    if (parsed.q <= 0) e.push("Enter a quantity greater than zero.");
    else if (parsed.q > request.owned)
      e.push(`You only hold ${qtyText(request.owned)} share(s).`);
    if (parsed.p <= 0) e.push("Enter a sell price greater than zero.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) e.push("Enter a valid sell date.");
    return e;
  }, [request, parsed, date]);

  if (!request) return null;

  const ccy = request.currency;
  const proceeds = parsed.q * parsed.p;
  const cost = parsed.q * request.buyPrice;
  const pl = proceeds - cost;
  const plPct = cost !== 0 ? (pl / cost) * 100 : null;
  const remaining = request.owned - parsed.q;
  const partial = parsed.q > 0 && remaining > 0;
  const valid = errors.length === 0;

  const submit = () => {
    if (!valid) return;
    onConfirm({ quantity: parsed.q, sellPrice: parsed.p, sellDate: date });
  };

  const field =
    "w-full rounded border border-slate-300 px-2 py-1 text-[13px] tabular-nums outline-none focus:border-[#8a5a00] focus:ring-1 focus:ring-[#8a5a00]";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && valid) submit();
        }}
      >
        {/* Header */}
        <div className="flex items-center gap-2 bg-gradient-to-r from-[#6b4500] to-[#8a5a00] px-4 py-2.5 text-white">
          <span className="text-lg">💰</span>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">Sell {request.symbol}</div>
            <div className="truncate text-[11px] text-amber-100">
              {request.name || "Holding"} · {qtyText(request.owned)} held @{" "}
              {money(request.buyPrice, ccy)}
            </div>
          </div>
          <button
            onClick={onCancel}
            className="ml-auto rounded px-2 text-lg leading-none hover:bg-white/20"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Form */}
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-0.5 block text-[11px] font-semibold text-slate-600">
                Quantity to sell
              </span>
              <input
                ref={qtyRef}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                inputMode="decimal"
                className={field}
              />
              <div className="mt-0.5 flex items-center gap-2 text-[10.5px]">
                <button
                  onClick={() => setQty(String(request.owned))}
                  className="font-semibold text-[#8a5a00] underline hover:no-underline"
                >
                  All ({qtyText(request.owned)})
                </button>
                <button
                  onClick={() => setQty(String(request.owned / 2))}
                  className="font-semibold text-[#8a5a00] underline hover:no-underline"
                >
                  Half
                </button>
              </div>
            </label>

            <label className="block">
              <span className="mb-0.5 block text-[11px] font-semibold text-slate-600">
                Sell price ({ccy})
              </span>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                inputMode="decimal"
                className={field}
              />
              {request.livePrice !== null && (
                <button
                  onClick={() => setPrice(String(request.livePrice))}
                  className="mt-0.5 text-[10.5px] font-semibold text-[#8a5a00] underline hover:no-underline"
                >
                  Use live {money(request.livePrice, ccy)}
                </button>
              )}
            </label>
          </div>

          <label className="block">
            <span className="mb-0.5 block text-[11px] font-semibold text-slate-600">
              Sell date
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={field}
            />
          </label>

          {/* Live preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[12px]">
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">Proceeds</span>
              <span className="font-semibold tabular-nums">{money(proceeds, ccy)}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">Cost basis</span>
              <span className="tabular-nums text-slate-600">{money(cost, ccy)}</span>
            </div>
            <div className="mt-1 flex justify-between border-t border-slate-200 pt-1">
              <span className="font-semibold text-slate-600">Realized P&amp;L</span>
              <span
                className={`font-bold tabular-nums ${
                  pl >= 0 ? "text-emerald-700" : "text-red-600"
                }`}
              >
                {pl >= 0 ? "▲" : "▼"} {money(pl, ccy)}
                {plPct !== null &&
                  ` (${plPct >= 0 ? "+" : ""}${plPct.toFixed(2)}%)`}
              </span>
            </div>
            <div className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">
              {partial ? (
                <>
                  Partial sale — <b>{qtyText(remaining)}</b> share(s) stay in your
                  portfolio.
                </>
              ) : parsed.q > 0 ? (
                <>Full exit — the position moves to Inactive Shares.</>
              ) : (
                <>Enter a quantity to preview.</>
              )}
            </div>
          </div>

          {errors.length > 0 && (
            <div className="rounded-md bg-red-50 px-3 py-1.5 text-[11.5px] text-red-700">
              {errors.map((e, i) => (
                <div key={i}>• {e}</div>
              ))}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
          <button
            onClick={onCancel}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-[12.5px] font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={!valid}
            className="rounded bg-[#8a5a00] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#6b4500] disabled:opacity-40"
          >
            {partial
              ? `Sell ${qtyText(parsed.q)} share(s)`
              : `Sell all ${qtyText(request.owned)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
