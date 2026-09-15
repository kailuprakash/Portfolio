"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type ReturnRequest = {
  saleId: number;
  symbol: string;
  name: string;
  soldQty: number;
  buyPrice: number;
  sellPrice: number;
  currency: string;
  buyDate: string | null;
  /** Quantity already open in the portfolio, if any. */
  existingQty: number;
  existingBuyPrice: number;
};

export type ReturnResult = {
  quantity: number;
  buyPrice: number;
  buyDate: string | null;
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

export default function ReturnDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: ReturnRequest | null;
  onCancel: () => void;
  onConfirm: (r: ReturnResult) => void;
}) {
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [date, setDate] = useState("");
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!request) return;
    setQty(String(request.soldQty));
    setPrice(String(request.buyPrice));
    setDate(request.buyDate ?? "");
    const t = setTimeout(() => {
      qtyRef.current?.focus();
      qtyRef.current?.select();
    }, 30);
    return () => clearTimeout(t);
  }, [request]);

  const parsed = useMemo(() => {
    const q = parseFloat(qty.replace(/[^0-9.\-]/g, ""));
    const p = parseFloat(price.replace(/[^0-9.\-]/g, ""));
    return { q: Number.isFinite(q) ? q : 0, p: Number.isFinite(p) ? p : 0 };
  }, [qty, price]);

  const errors = useMemo(() => {
    if (!request) return [] as string[];
    const e: string[] = [];
    if (parsed.q <= 0) e.push("Enter a quantity greater than zero.");
    else if (parsed.q > request.soldQty)
      e.push(`This sale only recorded ${qtyText(request.soldQty)} share(s).`);
    if (parsed.p <= 0) e.push("Enter a buy price greater than zero.");
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
      e.push("Buy date must be YYYY-MM-DD (or left blank).");
    return e;
  }, [request, parsed, date]);

  if (!request) return null;

  const ccy = request.currency;
  const remaining = request.soldQty - parsed.q;
  const partial = parsed.q > 0 && remaining > 0;
  const merging = request.existingQty > 0;
  const valid = errors.length === 0;

  // Weighted-average cost basis after merging back into an open position.
  const mergedQty = request.existingQty + parsed.q;
  const mergedBuy =
    mergedQty > 0
      ? (request.existingQty * request.existingBuyPrice + parsed.q * parsed.p) /
        mergedQty
      : parsed.p;

  const submit = () => {
    if (!valid) return;
    onConfirm({
      quantity: parsed.q,
      buyPrice: parsed.p,
      buyDate: date.trim() || null,
    });
  };

  const field =
    "w-full rounded border border-slate-300 px-2 py-1 text-[13px] tabular-nums outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]";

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
        <div className="flex items-center gap-2 bg-gradient-to-r from-[#12512f] to-[#217346] px-4 py-2.5 text-white">
          <span className="text-lg">↩</span>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">
              Return {request.symbol} to portfolio
            </div>
            <div className="truncate text-[11px] text-emerald-100">
              Sold {qtyText(request.soldQty)} @ {money(request.sellPrice, ccy)} ·
              bought @ {money(request.buyPrice, ccy)}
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
                Quantity to return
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
                  onClick={() => setQty(String(request.soldQty))}
                  className="font-semibold text-[#217346] underline hover:no-underline"
                >
                  All ({qtyText(request.soldQty)})
                </button>
                <button
                  onClick={() => setQty(String(request.soldQty / 2))}
                  className="font-semibold text-[#217346] underline hover:no-underline"
                >
                  Half
                </button>
              </div>
            </label>

            <label className="block">
              <span className="mb-0.5 block text-[11px] font-semibold text-slate-600">
                Buy price ({ccy})
              </span>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                inputMode="decimal"
                className={field}
              />
              <button
                onClick={() => setPrice(String(request.buyPrice))}
                className="mt-0.5 text-[10.5px] font-semibold text-[#217346] underline hover:no-underline"
              >
                Original {money(request.buyPrice, ccy)}
              </button>
            </label>
          </div>

          <label className="block">
            <span className="mb-0.5 block text-[11px] font-semibold text-slate-600">
              Buy date <span className="font-normal text-slate-400">(optional)</span>
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={field}
            />
          </label>

          {/* Preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[12px]">
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">Returning</span>
              <span className="font-semibold tabular-nums">
                {qtyText(parsed.q)} @ {money(parsed.p, ccy)}
              </span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-slate-500">Cost basis added</span>
              <span className="tabular-nums text-slate-600">
                {money(parsed.q * parsed.p, ccy)}
              </span>
            </div>
            {merging && (
              <div className="mt-1 border-t border-slate-200 pt-1">
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-500">Merging with</span>
                  <span className="tabular-nums text-slate-600">
                    {qtyText(request.existingQty)} @{" "}
                    {money(request.existingBuyPrice, ccy)}
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="font-semibold text-slate-600">
                    New position
                  </span>
                  <span className="font-bold tabular-nums text-[#217346]">
                    {qtyText(mergedQty)} @ {money(mergedBuy, ccy)}
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-400">
                  weighted-average cost basis
                </div>
              </div>
            )}
            <div className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">
              {partial ? (
                <>
                  Partial return — <b>{qtyText(remaining)}</b> share(s) stay logged
                  as sold.
                </>
              ) : parsed.q > 0 ? (
                <>Full undo — this sale record will be removed.</>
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
            className="rounded bg-[#217346] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#1a5c38] disabled:opacity-40"
          >
            {partial
              ? `Return ${qtyText(parsed.q)} share(s)`
              : `Return all ${qtyText(request.soldQty)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
