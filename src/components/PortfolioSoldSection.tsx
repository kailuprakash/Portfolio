"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkbookNavigation } from "@/components/WorkbookNavigation";
import { WORKBOOK_IMPORTED_EVENT } from "@/components/ImportWorkbookButton";
import { PORTFOLIO_DATA_CHANGED_EVENT } from "@/lib/portfolio-events";

type SoldRow = {
  id: number;
  symbol: string;
  name: string;
  quantity: string;
  buyPrice: string;
  buyDate: string | null;
  sellPrice: string;
  sellDate: string | null;
  currency: string;
  notes: string;
};

type Currency = "USD" | "INR";

type RestoreDraft = {
  saleId: number;
  quantity: string;
};

const moneyFormatters = new Map<string, Intl.NumberFormat>();

function numberValue(value: string | number | null | undefined): number {
  const parsed = Number(String(value ?? "").replace(/[$₹,%\s,]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value: number | null, currency: Currency): string {
  if (value === null || !Number.isFinite(value)) return "—";
  let formatter = moneyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    moneyFormatters.set(currency, formatter);
  }
  return formatter.format(value);
}

function calculate(row: SoldRow) {
  const quantity = numberValue(row.quantity);
  const cost = quantity * numberValue(row.buyPrice);
  const proceeds = quantity * numberValue(row.sellPrice);
  const gain = proceeds - cost;
  const gainPct = cost !== 0 ? (gain / cost) * 100 : null;
  let days: number | null = null;
  if (row.buyDate && row.sellDate) {
    const start = new Date(`${row.buyDate}T00:00:00`).getTime();
    const end = new Date(`${row.sellDate}T00:00:00`).getTime();
    if (Number.isFinite(start) && Number.isFinite(end)) {
      days = Math.max(0, Math.floor((end - start) / 86_400_000));
    }
  }
  return {
    quantity,
    cost,
    proceeds,
    gain,
    gainPct,
    days,
    longTerm: days !== null && days >= 365,
  };
}

function percentage(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

const columns = [
  { key: "symbol", label: "Symbol", width: 116, align: "left" },
  { key: "name", label: "Company / Asset", width: 190, align: "left" },
  { key: "quantity", label: "Qty Sold", width: 90, align: "right" },
  { key: "buyPrice", label: "Buy Price", width: 105, align: "right" },
  { key: "buyDate", label: "Buy Date", width: 110, align: "left" },
  { key: "sellPrice", label: "Sell Price", width: 105, align: "right" },
  { key: "sellDate", label: "Sell Date", width: 110, align: "left" },
  { key: "holdingDays", label: "Holding Days", width: 112, align: "right" },
  { key: "cost", label: "Cost Basis", width: 115, align: "right" },
  { key: "proceeds", label: "Proceeds", width: 115, align: "right" },
  { key: "gain", label: "Realized P&L", width: 120, align: "right" },
  { key: "gainPct", label: "P&L %", width: 88, align: "right" },
  { key: "notes", label: "Notes", width: 210, align: "left" },
] as const;

export default function PortfolioSoldSection() {
  const { currentSheet } = useWorkbookNavigation();
  const currency: Currency = currentSheet === "india" ? "INR" : "USD";
  const marketLabel = currency === "INR" ? "India" : "US";
  const marketIcon = currency === "INR" ? "🇮🇳" : "🇺🇸";

  const [rows, setRows] = useState<SoldRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const [restoreDraft, setRestoreDraft] = useState<RestoreDraft | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [restoring, setRestoring] = useState(false);

  const loadRows = useCallback(async () => {
    try {
      const response = await fetch("/api/sold-shares", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to load sale history");
      const data: SoldRow[] = await response.json();
      setRows(data);
    } catch {
      setStatus("Could not load sold shares");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRows();
    const reload = () => void loadRows();
    window.addEventListener(PORTFOLIO_DATA_CHANGED_EVENT, reload);
    window.addEventListener(WORKBOOK_IMPORTED_EVENT, reload);
    return () => {
      window.removeEventListener(PORTFOLIO_DATA_CHANGED_EVENT, reload);
      window.removeEventListener(WORKBOOK_IMPORTED_EVENT, reload);
    };
  }, [loadRows]);

  const marketRows = useMemo(
    () => rows.filter((row) => (row.currency === "INR" ? "INR" : "USD") === currency),
    [rows, currency]
  );

  useEffect(() => {
    setSelectedId((current) =>
      current !== null && marketRows.some((row) => row.id === current)
        ? current
        : marketRows[0]?.id ?? null
    );
    setRestoreDraft(null);
    setRestoreError("");
  }, [currency, marketRows]);

  const totals = useMemo(() => {
    let cost = 0;
    let proceeds = 0;
    for (const row of marketRows) {
      const computed = calculate(row);
      cost += computed.cost;
      proceeds += computed.proceeds;
    }
    const gain = proceeds - cost;
    return {
      cost,
      proceeds,
      gain,
      gainPct: cost !== 0 ? (gain / cost) * 100 : null,
    };
  }, [marketRows]);

  const selected = marketRows.find((row) => row.id === selectedId) ?? null;
  const restoreSale = restoreDraft
    ? marketRows.find((row) => row.id === restoreDraft.saleId) ?? null
    : null;

  const openRestore = () => {
    if (!selected) return;
    setRestoreError("");
    setRestoreDraft({
      saleId: selected.id,
      quantity: String(numberValue(selected.quantity)),
    });
  };

  const restoreShares = async () => {
    if (!restoreDraft || !restoreSale) return;
    const quantity = numberValue(restoreDraft.quantity);
    const available = numberValue(restoreSale.quantity);
    if (quantity <= 0 || quantity > available) {
      setRestoreError(`Quantity must be between 0 and ${available}.`);
      return;
    }

    setRestoring(true);
    setRestoreError("");
    try {
      const response = await fetch(
        `/api/sold-shares/${restoreSale.id}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quantity }),
        }
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setRestoreError(result.error || "Restore failed");
        return;
      }

      if (result.remainingSoldQuantity <= 0) {
        setRows((current) => current.filter((row) => row.id !== restoreSale.id));
      } else {
        setRows((current) =>
          current.map((row) =>
            row.id === restoreSale.id
              ? { ...row, quantity: String(result.remainingSoldQuantity) }
              : row
          )
        );
      }
      setRestoreDraft(null);
      setStatus(
        `${quantity} ${restoreSale.symbol} restored to ${marketLabel} Portfolio`
      );
      window.dispatchEvent(new Event(PORTFOLIO_DATA_CHANGED_EVENT));
    } catch {
      setRestoreError("Failed to restore shares. Check your connection.");
    } finally {
      setRestoring(false);
    }
  };

  const valueFor = (row: SoldRow, key: (typeof columns)[number]["key"]) => {
    const computed = calculate(row);
    if (key === "symbol") return row.symbol;
    if (key === "name") return row.name;
    if (key === "quantity") return String(computed.quantity);
    if (key === "buyPrice") return money(numberValue(row.buyPrice), currency);
    if (key === "buyDate") return row.buyDate ?? "";
    if (key === "sellPrice") return money(numberValue(row.sellPrice), currency);
    if (key === "sellDate") return row.sellDate ?? "";
    if (key === "holdingDays")
      return computed.days === null ? "—" : `${computed.days.toLocaleString()} days`;
    if (key === "cost") return money(computed.cost, currency);
    if (key === "proceeds") return money(computed.proceeds, currency);
    if (key === "gain") return money(computed.gain, currency);
    if (key === "gainPct") return percentage(computed.gainPct);
    return row.notes;
  };

  return (
    <section
      data-sold-shares-section
      className="mt-4 border-t-4 border-[#217346] bg-white"
      style={{ width: 1630, minWidth: 1630 }}
    >
      <div className="sticky left-0 flex w-screen max-w-full flex-wrap items-center gap-2 border-b border-emerald-200 bg-gradient-to-r from-emerald-50 to-white px-3 py-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#217346]">
            {marketIcon} {marketLabel} Portfolio
          </div>
          <h2 className="text-sm font-bold text-slate-800">Sold Shares</h2>
        </div>
        <div className="ml-2 flex flex-wrap gap-1.5 text-[10px] tabular-nums">
          <span className="rounded bg-white px-2 py-1 shadow-sm ring-1 ring-slate-200">
            Proceeds <strong>{money(totals.proceeds, currency)}</strong>
          </span>
          <span
            className={`rounded px-2 py-1 shadow-sm ring-1 ${
              totals.gain >= 0
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : "bg-red-50 text-red-700 ring-red-200"
            }`}
          >
            Realized P&amp;L <strong>{money(totals.gain, currency)}</strong>{" "}
            <strong>({percentage(totals.gainPct)})</strong>
          </span>
        </div>
        {status && <span className="text-[10px] text-slate-500">{status}</span>}
        <button
          type="button"
          onClick={openRestore}
          disabled={!selected}
          className="ml-auto rounded bg-[#217346] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#185b38] disabled:bg-slate-300"
        >
          ↩ Restore Shares
        </button>
      </div>

      {loading ? (
        <div className="p-5 text-slate-500">Loading sold shares…</div>
      ) : marketRows.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">
          No {marketLabel} shares have been sold yet. Use <strong>Record Sale</strong>{" "}
          from the portfolio table above.
        </div>
      ) : (
        <>
          <div className="flex border-b border-slate-300 bg-slate-100 text-[10px] font-bold text-slate-600">
            <div
              className="sticky left-0 z-20 flex items-center justify-center border-r border-slate-300 bg-slate-200"
              style={{ width: 44, minWidth: 44, height: 28 }}
            >
              #
            </div>
            {columns.map((column, index) => (
              <div
                key={column.key}
                className={`flex items-center border-r border-slate-300 px-1.5 ${
                  column.align === "right" ? "justify-end" : "justify-start"
                } ${
                  index === 0
                    ? "sticky left-[44px] z-20 border-r-2 border-r-slate-400 bg-slate-100"
                    : ""
                }`}
                style={{ width: column.width, minWidth: column.width, height: 28 }}
              >
                {column.label}
              </div>
            ))}
          </div>

          {marketRows.map((row, rowIndex) => {
            const computed = calculate(row);
            const isSelected = selectedId === row.id;
            return (
              <div
                key={row.id}
                onClick={() => setSelectedId(row.id)}
                className={`flex cursor-pointer border-b text-[11px] ${
                  computed.longTerm
                    ? "border-emerald-200 bg-emerald-50"
                    : "border-slate-200 bg-white"
                } ${isSelected ? "outline outline-2 -outline-offset-2 outline-[#217346]" : ""}`}
              >
                <div
                  className={`sticky left-0 z-10 flex items-center justify-center border-r border-slate-300 ${
                    computed.longTerm
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 text-slate-500"
                  }`}
                  style={{ width: 44, minWidth: 44, height: 27 }}
                >
                  {rowIndex + 1}
                </div>
                {columns.map((column, columnIndex) => {
                  const isGain = column.key === "gain" || column.key === "gainPct";
                  return (
                    <div
                      key={column.key}
                      className={`flex items-center border-r border-slate-200 px-1.5 tabular-nums ${
                        column.align === "right" ? "justify-end" : "justify-start"
                      } ${
                        columnIndex === 0
                          ? `sticky left-[44px] z-10 border-r-2 border-r-slate-400 ${
                              computed.longTerm ? "bg-emerald-50" : "bg-white"
                            }`
                          : ""
                      } ${
                        isGain
                          ? computed.gain >= 0
                            ? "font-semibold text-emerald-700"
                            : "font-semibold text-red-600"
                          : "text-slate-700"
                      }`}
                      style={{ width: column.width, minWidth: column.width, height: 27 }}
                    >
                      <span className="truncate">{valueFor(row, column.key)}</span>
                      {column.key === "holdingDays" && computed.days !== null && (
                        <span
                          className={`ml-1 rounded px-1 text-[8px] font-bold text-white ${
                            computed.longTerm ? "bg-[#217346]" : "bg-amber-500"
                          }`}
                        >
                          {computed.longTerm ? "LT" : "ST"}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </>
      )}

      {restoreDraft && restoreSale && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Restore sold shares"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !restoring) {
              setRestoreDraft(null);
              setRestoreError("");
            }
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center bg-[#217346] px-5 py-3 text-white">
              <div>
                <h3 className="font-semibold">Restore {restoreSale.symbol}</h3>
                <p className="text-[10px] text-emerald-100">
                  Return all or part to {marketLabel} Portfolio
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestoreDraft(null)}
                disabled={restoring}
                className="ml-auto rounded px-2 text-xl hover:bg-white/10"
              >
                ×
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <strong>{restoreSale.name || restoreSale.symbol}</strong>
                <div className="mt-1 text-emerald-700">
                  Available: {numberValue(restoreSale.quantity)} · Original buy price:{" "}
                  {money(numberValue(restoreSale.buyPrice), currency)}
                </div>
              </div>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Quantity to restore</span>
                <input
                  autoFocus
                  value={restoreDraft.quantity}
                  inputMode="decimal"
                  onChange={(event) => {
                    setRestoreDraft((draft) =>
                      draft ? { ...draft, quantity: event.target.value } : draft
                    );
                    setRestoreError("");
                  }}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-base outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2 rounded bg-slate-100 p-3 text-center text-xs">
                <div>
                  <div className="text-[9px] uppercase text-slate-500">Restore</div>
                  <strong>{numberValue(restoreDraft.quantity)}</strong>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-slate-500">Remain sold</div>
                  <strong>
                    {Math.max(
                      0,
                      numberValue(restoreSale.quantity) -
                        numberValue(restoreDraft.quantity)
                    )}
                  </strong>
                </div>
              </div>
              {restoreError && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {restoreError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setRestoreDraft(null)}
                disabled={restoring}
                className="rounded border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={restoreShares}
                disabled={restoring}
                className="rounded bg-[#217346] px-4 py-2 font-semibold text-white hover:bg-[#185b38] disabled:opacity-50"
              >
                {restoring ? "Restoring…" : "Restore to Portfolio"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
