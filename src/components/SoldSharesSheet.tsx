"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkbookNavigation } from "@/components/WorkbookNavigation";
import ExportWorkbookButton from "@/components/ExportWorkbookButton";
import ImportWorkbookButton, {
  WORKBOOK_IMPORTED_EVENT,
} from "@/components/ImportWorkbookButton";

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

type EditableKey =
  | "symbol"
  | "name"
  | "quantity"
  | "buyPrice"
  | "buyDate"
  | "sellPrice"
  | "sellDate"
  | "currency"
  | "notes";

type MarketFilter = "USD" | "INR";

const moneyCache = new Map<string, Intl.NumberFormat>();
function money(value: number | null, currency: string) {
  if (value === null || !Number.isFinite(value)) return "—";
  let formatter = moneyCache.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    moneyCache.set(currency, formatter);
  }
  return formatter.format(value);
}

function numeric(value: string | number | null | undefined) {
  const result = Number(String(value ?? "").replace(/[$₹,%\s,]/g, ""));
  return Number.isFinite(result) ? result : 0;
}

function rowCurrency(row: SoldRow): "USD" | "INR" {
  return row.currency === "INR" ? "INR" : "USD";
}

function calculate(row: SoldRow) {
  const quantity = numeric(row.quantity);
  const cost = quantity * numeric(row.buyPrice);
  const proceeds = quantity * numeric(row.sellPrice);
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
  return { quantity, cost, proceeds, gain, gainPct, days, longTerm: days !== null && days >= 365 };
}

function percent(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

const columns = [
  { key: "symbol", label: "Symbol", letter: "A", width: 116, align: "left" },
  { key: "name", label: "Company / Asset", letter: "B", width: 180, align: "left" },
  { key: "quantity", label: "Qty Sold", letter: "C", width: 88, align: "right" },
  { key: "buyPrice", label: "Buy Price", letter: "D", width: 105, align: "right" },
  { key: "buyDate", label: "Buy Date", letter: "E", width: 112, align: "left" },
  { key: "sellPrice", label: "Sell Price", letter: "F", width: 105, align: "right" },
  { key: "sellDate", label: "Sell Date", letter: "G", width: 112, align: "left" },
  { key: "cost", label: "Cost Basis", letter: "H", width: 115, align: "right" },
  { key: "proceeds", label: "Proceeds", letter: "I", width: 115, align: "right" },
  { key: "gain", label: "Realized P&L", letter: "J", width: 122, align: "right" },
  { key: "gainPct", label: "P&L %", letter: "K", width: 88, align: "right" },
  { key: "holding", label: "Holding", letter: "L", width: 100, align: "left" },
  { key: "currency", label: "CCY", letter: "M", width: 70, align: "left" },
  { key: "notes", label: "Notes", letter: "N", width: 210, align: "left" },
] as const;

export default function SoldSharesSheet() {
  const { openSheet } = useWorkbookNavigation();
  const [rows, setRows] = useState<SoldRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filter, setFilter] = useState<MarketFilter>("USD");
  const [status, setStatus] = useState("Ready");
  const [saving, setSaving] = useState<number | null>(null);
  const [restoreDraft, setRestoreDraft] = useState<{
    saleId: number;
    quantity: string;
  } | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [restoring, setRestoring] = useState(false);

  const loadRows = useCallback(async () => {
    try {
      const response = await fetch("/api/sold-shares", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed");
      const data: SoldRow[] = await response.json();
      setRows(data);
      setSelectedId((current) => current ?? data[0]?.id ?? null);
      setStatus("Sale history loaded");
    } catch {
      setStatus("Failed to load sold shares");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    const reloadAfterImport = () => void loadRows();
    window.addEventListener(WORKBOOK_IMPORTED_EVENT, reloadAfterImport);
    return () =>
      window.removeEventListener(WORKBOOK_IMPORTED_EVENT, reloadAfterImport);
  }, [loadRows]);

  const visibleRows = useMemo(
    () => rows.filter((row) => rowCurrency(row) === filter),
    [rows, filter]
  );

  const totals = useMemo(() => {
    const initial = {
      USD: { cost: 0, proceeds: 0, gain: 0, count: 0 },
      INR: { cost: 0, proceeds: 0, gain: 0, count: 0 },
    };
    for (const row of visibleRows) {
      const calc = calculate(row);
      const bucket = initial[rowCurrency(row)];
      bucket.cost += calc.cost;
      bucket.proceeds += calc.proceeds;
      bucket.gain += calc.gain;
      bucket.count++;
    }
    return initial;
  }, [visibleRows]);

  const updateLocal = (id: number, key: EditableKey, value: string) => {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, [key]: value } : row))
    );
  };

  const persist = async (row: SoldRow, key: EditableKey) => {
    let value: string | number | null = row[key] ?? null;
    if (key === "quantity" || key === "buyPrice" || key === "sellPrice") {
      value = numeric(String(value));
    }
    const payload: Record<string, string | number | null> = { [key]: value };
    if (key === "symbol") {
      payload.symbol = row.symbol.trim().toUpperCase();
      const inferred =
        payload.symbol.endsWith(".NS") || payload.symbol.endsWith(".BO")
          ? "INR"
          : row.currency;
      payload.currency = inferred;
      setRows((current) =>
        current.map((item) =>
          item.id === row.id
            ? { ...item, symbol: String(payload.symbol), currency: inferred }
            : item
        )
      );
    }
    setSaving(row.id);
    setStatus("Saving…");
    try {
      const response = await fetch(`/api/sold-shares/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setStatus(response.ok ? "All changes saved" : "Save failed");
    } catch {
      setStatus("Save failed — check connection");
    } finally {
      setSaving(null);
    }
  };

  const addRow = async () => {
    setStatus("Adding sale record…");
    const today = new Date().toISOString().slice(0, 10);
    try {
      const response = await fetch("/api/sold-shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: "",
          name: "",
          quantity: 0,
          buyPrice: 0,
          sellPrice: 0,
          sellDate: today,
          currency: filter === "INR" ? "INR" : "USD",
        }),
      });
      if (!response.ok) throw new Error("Failed");
      const row: SoldRow = await response.json();
      setRows((current) => [row, ...current]);
      setSelectedId(row.id);
      setStatus("Sale row added — enter the details");
    } catch {
      setStatus("Failed to add sale record");
    }
  };

  const openRestoreDialog = () => {
    if (selectedId === null) return;
    const sale = rows.find((row) => row.id === selectedId);
    if (!sale) return;
    setRestoreError("");
    setRestoreDraft({ saleId: sale.id, quantity: String(numeric(sale.quantity)) });
  };

  const restoreSelected = async () => {
    if (!restoreDraft) return;
    const sale = rows.find((row) => row.id === restoreDraft.saleId);
    if (!sale) {
      setRestoreError("This sale record is no longer available.");
      return;
    }

    const quantity = numeric(restoreDraft.quantity);
    const soldQuantity = numeric(sale.quantity);
    if (quantity <= 0 || quantity > soldQuantity) {
      setRestoreError(`Quantity must be between 0 and ${soldQuantity}.`);
      return;
    }

    setRestoring(true);
    setRestoreError("");
    setStatus("Restoring shares to Portfolio…");
    try {
      const response = await fetch(`/api/sold-shares/${sale.id}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setRestoreError(result.error || "Restore failed");
        return;
      }

      if (result.remainingSoldQuantity <= 0) {
        setRows((current) => current.filter((row) => row.id !== sale.id));
        setSelectedId(null);
      } else {
        setRows((current) =>
          current.map((row) =>
            row.id === sale.id
              ? { ...row, quantity: String(result.remainingSoldQuantity) }
              : row
          )
        );
      }
      setRestoreDraft(null);
      setStatus(
        `${quantity} ${sale.symbol} restored to Portfolio${
          result.merged ? " and merged with the active position" : ""
        }${
          result.remainingSoldQuantity > 0
            ? `; ${result.remainingSoldQuantity} remain in Sold Shares`
            : "; sale record completed"
        }`
      );
    } catch {
      setRestoreError("Failed to restore shares. Check your connection.");
      setStatus("Restore failed");
    } finally {
      setRestoring(false);
    }
  };

  const cellValue = (row: SoldRow, key: (typeof columns)[number]["key"]) => {
    const calc = calculate(row);
    const currency = rowCurrency(row);
    if (key === "cost") return money(calc.cost, currency);
    if (key === "proceeds") return money(calc.proceeds, currency);
    if (key === "gain") return money(calc.gain, currency);
    if (key === "gainPct") return percent(calc.gainPct);
    if (key === "holding")
      return calc.days === null
        ? "—"
        : `${calc.days}d ${calc.longTerm ? "· LT" : "· ST"}`;
    return String(row[key as keyof SoldRow] ?? "");
  };

  const editable = new Set<string>([
    "symbol",
    "name",
    "quantity",
    "buyPrice",
    "buyDate",
    "sellPrice",
    "sellDate",
    "currency",
    "notes",
  ]);
  const totalWidth = 44 + columns.reduce((sum, column) => sum + column.width, 0);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const restoreSale = restoreDraft
    ? rows.find((row) => row.id === restoreDraft.saleId) ?? null
    : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#f3f2f1] text-[13px] text-slate-900">
      <header className="flex shrink-0 flex-wrap items-center gap-2 bg-[#185b38] px-2 py-1 text-white">
        <div className="flex h-7 w-7 items-center justify-center rounded bg-white/15 text-xs font-bold">X</div>
        <div>
          <div className="text-xs font-semibold leading-tight">My Portfolio</div>
          <div className="text-[9px] leading-tight text-emerald-100">Sold Shares · Realized P&amp;L</div>
        </div>
        <div className="flex w-full min-w-0 items-center justify-between gap-2 text-right sm:ml-auto sm:w-auto sm:justify-end">
          <div>
            <div className="text-[8px] uppercase tracking-wide text-emerald-200">
              {filter === "USD" ? "🇺🇸 US" : "🇮🇳 India"} realized P&L
            </div>
            <div
              className={`text-sm font-bold leading-tight tabular-nums ${
                totals[filter].gain >= 0 ? "text-emerald-200" : "text-red-300"
              }`}
            >
              {money(totals[filter].gain, filter)}
            </div>
            <div className="text-[8px] leading-tight text-emerald-100">
              Proceeds {money(totals[filter].proceeds, filter)}
            </div>
          </div>
          <div className="flex overflow-hidden rounded border border-white/30 text-[9px] font-semibold">
            {(["USD", "INR"] as const).map((item) => (
              <button
                key={item}
                onClick={() => setFilter(item)}
                className={`px-2 py-0.5 ${
                  filter === item ? "bg-white text-[#185b38]" : "hover:bg-white/10"
                }`}
              >
                {item === "USD" ? "🇺🇸 US" : "🇮🇳 India"}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[#d1d1d1] bg-white px-2 py-1 text-[11px]">
        <button
          onClick={addRow}
          className="rounded border border-[#c8c8c8] px-2 py-1 font-medium hover:border-[#217346] hover:bg-[#e6f2ec]"
        >
          ＋ New Sale
        </button>
        <button
          onClick={openRestoreDialog}
          disabled={selectedId === null}
          title="Restore all or part of this sold quantity to Portfolio"
          className="rounded border border-[#217346] bg-[#217346] px-2 py-1 font-semibold text-white hover:bg-[#185b38] disabled:border-slate-300 disabled:bg-slate-300"
        >
          ↩ Restore Shares
        </button>
        <ExportWorkbookButton onStatus={setStatus} />
        <ImportWorkbookButton onStatus={setStatus} />
        <div className="ml-auto hidden whitespace-nowrap text-[10px] text-slate-500 xl:block">
          {saving !== null ? "Saving row…" : "Realized P&L = proceeds − cost"}
        </div>
      </div>

      <div className="flex h-7 items-center border-b border-[#d1d1d1] bg-white">
        <div className="flex h-full w-16 items-center justify-center border-r border-[#d1d1d1] font-semibold text-slate-600">
          {selected ? selected.symbol || `Sale #${selected.id}` : "—"}
        </div>
        <div className="flex h-full w-8 items-center justify-center border-r border-[#d1d1d1] italic text-slate-400">fx</div>
        <div className="truncate px-2 text-slate-600">
          {selected
            ? `Realized: ${money(calculate(selected).gain, rowCurrency(selected))} · Held ${
                calculate(selected).days ?? "—"
              } days`
            : "Select a sale record"}
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-white">
        <div style={{ width: totalWidth }}>
          <div className="sticky top-0 z-30 flex border-b border-[#c6c6c6] bg-[#e6e6e6]">
            <div
              className="sticky left-0 z-40 border-r border-[#c6c6c6] bg-[#e6e6e6]"
              style={{ width: 44, minWidth: 44 }}
            />
            {columns.map((column, index) => (
              <div
                key={column.key}
                className={`flex flex-col items-center justify-center border-r py-0.5 text-slate-600 ${
                  index === 0
                    ? "sticky left-[44px] z-40 border-r-2 border-[#a8b8ae] bg-[#e6e6e6]"
                    : "border-[#c6c6c6]"
                }`}
                style={{ width: column.width, minWidth: column.width }}
              >
                <span className="text-[10px] font-semibold leading-none">{column.letter}</span>
                <span className="text-[11px] font-semibold leading-tight">
                  {column.label}
                  {!editable.has(column.key) && <span className="ml-0.5 text-slate-400">ƒ</span>}
                </span>
              </div>
            ))}
          </div>

          {loading ? (
            <div className="p-6 text-slate-500">Loading sold shares…</div>
          ) : visibleRows.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              <div className="mb-2 text-2xl">📄</div>
              No sold shares in this market yet. Use <strong>New Sale</strong> or record a sale from the Portfolio tab.
            </div>
          ) : (
            visibleRows.map((row, rowIndex) => {
              const calc = calculate(row);
              const isSelected = selectedId === row.id;
              return (
                <div
                  key={row.id}
                  onClick={() => setSelectedId(row.id)}
                  className={`flex border-b ${
                    calc.longTerm ? "border-emerald-200 bg-emerald-50" : "border-[#e2e2e2]"
                  } ${isSelected ? "outline outline-2 -outline-offset-2 outline-[#217346]" : ""}`}
                >
                  <div
                    className={`sticky left-0 z-20 flex items-center justify-center border-r border-[#c6c6c6] text-[11px] font-semibold ${
                      calc.longTerm ? "bg-[#d4ecdd] text-[#0f5132]" : "bg-[#e6e6e6] text-slate-500"
                    }`}
                    style={{ width: 44, minWidth: 44, height: 28 }}
                  >
                    {rowIndex + 1}
                  </div>
                  {columns.map((column, columnIndex) => {
                    const isEditable = editable.has(column.key);
                    const isGain = column.key === "gain" || column.key === "gainPct";
                    const bg = calc.longTerm ? "bg-emerald-50" : "bg-white";
                    return (
                      <div
                        key={column.key}
                        className={`flex items-center px-1.5 tabular-nums ${
                          columnIndex === 0
                            ? `sticky left-[44px] z-20 border-r-2 border-[#a8b8ae] ${bg}`
                            : "border-r border-[#e2e2e2]"
                        } ${column.align === "right" ? "justify-end" : "justify-start"} ${
                          isGain ? (calc.gain >= 0 ? "font-semibold text-emerald-700" : "font-semibold text-red-600") : ""
                        }`}
                        style={{ width: column.width, minWidth: column.width, height: 28 }}
                      >
                        {isEditable ? (
                          column.key === "currency" ? (
                            <select
                              value={row.currency}
                              onChange={(event) => {
                                updateLocal(row.id, "currency", event.target.value);
                                void persist({ ...row, currency: event.target.value }, "currency");
                              }}
                              className="h-full w-full bg-transparent outline-none"
                            >
                              <option value="USD">USD</option>
                              <option value="INR">INR</option>
                            </select>
                          ) : (
                            <input
                              value={String(row[column.key as EditableKey] ?? "")}
                              type={column.key === "buyDate" || column.key === "sellDate" ? "date" : "text"}
                              inputMode={
                                column.key === "quantity" || column.key === "buyPrice" || column.key === "sellPrice"
                                  ? "decimal"
                                  : undefined
                              }
                              onChange={(event) => updateLocal(row.id, column.key as EditableKey, event.target.value)}
                              onBlur={() => void persist(row, column.key as EditableKey)}
                              className={`h-full w-full bg-transparent outline-none ${
                                column.align === "right" ? "text-right" : "text-left"
                              }`}
                            />
                          )
                        ) : (
                          <span className="truncate">
                            {cellValue(row, column.key)}
                            {column.key === "holding" && calc.longTerm && (
                              <span className="ml-1 rounded bg-[#217346] px-1 text-[9px] font-bold text-white">LT</span>
                            )}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>

      <footer className="flex items-center gap-1 border-t border-[#d1d1d1] bg-[#217346] px-3 py-1 text-[11px] text-white">
        <span className="mr-3">{status}</span>
        <button
          onClick={() => openSheet("us")}
          className="rounded-t bg-white/15 px-4 py-1 hover:bg-white/25"
        >
          🇺🇸 US Portfolio
        </button>
        <button
          onClick={() => openSheet("india")}
          className="rounded-t bg-white/15 px-4 py-1 hover:bg-white/25"
        >
          🇮🇳 India Portfolio
        </button>
        <button className="rounded-t bg-white px-4 py-1 font-semibold text-[#217346]">
          Sold Shares
        </button>
        <span className="ml-auto">
          {visibleRows.length} sale{visibleRows.length === 1 ? "" : "s"} shown
        </span>
      </footer>

      {restoreDraft && restoreSale && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Restore sold shares to portfolio"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !restoring) {
              setRestoreDraft(null);
              setRestoreError("");
            }
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-lg bg-white shadow-2xl">
            <div className="flex items-center bg-[#217346] px-5 py-3 text-white">
              <div>
                <div className="text-base font-semibold">
                  Restore Shares — {restoreSale.symbol}
                </div>
                <div className="text-[11px] text-emerald-100">
                  Return all or part of this sale to Portfolio
                </div>
              </div>
              <button
                onClick={() => {
                  setRestoreDraft(null);
                  setRestoreError("");
                }}
                disabled={restoring}
                className="ml-auto rounded px-2 py-1 text-lg hover:bg-white/15 disabled:opacity-50"
                aria-label="Close restore dialog"
              >
                ×
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <div className="font-semibold">
                  {restoreSale.name || restoreSale.symbol}
                </div>
                <div className="mt-0.5 text-emerald-700">
                  Sold quantity available: {numeric(restoreSale.quantity)} · Buy price:{" "}
                  {money(numeric(restoreSale.buyPrice), rowCurrency(restoreSale))}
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
                <div className="text-[11px] text-slate-500">
                  Enter any quantity from 0 to {numeric(restoreSale.quantity)}.
                </div>
              </label>

              {(() => {
                const available = numeric(restoreSale.quantity);
                const restoringQuantity = numeric(restoreDraft.quantity);
                const remaining = Math.max(0, available - restoringQuantity);
                const valid = restoringQuantity > 0 && restoringQuantity <= available;
                return (
                  <div className="grid grid-cols-3 gap-2 rounded bg-slate-100 p-3 text-center">
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">Restore</div>
                      <div className="font-semibold tabular-nums">
                        {restoringQuantity}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">
                        Cost returned
                      </div>
                      <div className="font-semibold tabular-nums">
                        {valid
                          ? money(
                              restoringQuantity * numeric(restoreSale.buyPrice),
                              rowCurrency(restoreSale)
                            )
                          : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">
                        Remain sold
                      </div>
                      <div className="font-semibold tabular-nums">{remaining}</div>
                    </div>
                  </div>
                );
              })()}

              <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-800">
                Restored shares use their original buy price and buy date. If the symbol
                already exists in Portfolio, quantities are merged and the average buy
                price is recalculated.
              </div>

              {restoreError && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {restoreError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
              <span className="text-[11px] text-slate-500">
                {numeric(restoreDraft.quantity) < numeric(restoreSale.quantity)
                  ? "Partial restore — this sale record will remain"
                  : "Full restore — this sale record will be removed"}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setRestoreDraft(null);
                    setRestoreError("");
                  }}
                  disabled={restoring}
                  className="rounded border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={restoreSelected}
                  disabled={restoring}
                  className="rounded bg-[#217346] px-4 py-2 font-semibold text-white hover:bg-[#185b38] disabled:opacity-50"
                >
                  {restoring ? "Restoring…" : "Restore to Portfolio"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
