"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SheetData } from "@/lib/export";
import { formatDateDisplay } from "./DateInput";
import ReturnDialog, {
  type ReturnRequest,
  type ReturnResult,
} from "./ReturnDialog";

/* ---------- Types ---------- */

export type SaleRow = {
  id: number;
  market?: string;
  symbol: string;
  name: string;
  quantity: string;
  buyPrice: string;
  sellPrice: string;
  currency: string;
  buyDate: string | null;
  sellDate: string | null;
  notes: string;
};

type ColKey =
  | "symbol"
  | "name"
  | "quantity"
  | "buyPrice"
  | "sellPrice"
  | "buyDate"
  | "sellDate"
  | "held"
  | "cost"
  | "proceeds"
  | "realized"
  | "realizedPct"
  | "notes";

type ColDef = {
  key: ColKey;
  label: string;
  width: number;
  editable: boolean;
  align: "left" | "right";
};

const COLS: ColDef[] = [
  { key: "symbol", label: "Symbol", width: 190, editable: false, align: "left" },
  { key: "name", label: "Company / Asset", width: 175, editable: true, align: "left" },
  { key: "quantity", label: "Qty Sold", width: 84, editable: true, align: "right" },
  { key: "buyPrice", label: "Buy Price", width: 96, editable: true, align: "right" },
  { key: "sellPrice", label: "Sell Price", width: 96, editable: true, align: "right" },
  { key: "buyDate", label: "Buy Date", width: 100, editable: true, align: "left" },
  { key: "sellDate", label: "Sell Date", width: 100, editable: true, align: "left" },
  { key: "held", label: "Held", width: 86, editable: false, align: "right" },
  { key: "cost", label: "Cost", width: 106, editable: false, align: "right" },
  { key: "proceeds", label: "Proceeds", width: 110, editable: false, align: "right" },
  { key: "realized", label: "Realized P&L", width: 116, editable: false, align: "right" },
  { key: "realizedPct", label: "P&L %", width: 80, editable: false, align: "right" },
  { key: "notes", label: "Notes", width: 170, editable: true, align: "left" },
];

const ROW_NUM_W = 44;

const LONG_TERM_DAYS = 365;

/* ---------- Helpers ---------- */

const fmtCache = new Map<string, Intl.NumberFormat>();
function moneyFmt(ccy: string) {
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
  return f;
}

function fmtMoney(v: number | null | undefined, ccy = "USD"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  return moneyFmt(ccy).format(v);
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function num(s: string | null | undefined): number {
  const n = parseFloat(String(s ?? "").replace(/[$,%\s,₹]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function fmtQty(v: number): string {
  if (!Number.isFinite(v)) return "";
  return v % 1 === 0
    ? v.toLocaleString("en-US")
    : v.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export function saleCurrency(row: SaleRow): string {
  if (row.market) return row.market.toUpperCase();
  if (row.currency) return row.currency.toUpperCase();
  const s = row.symbol.toUpperCase();
  return s.endsWith(".NS") || s.endsWith(".BO") ? "INR" : "USD";
}

function exchangeOf(symbol: string): string | null {
  const s = symbol.toUpperCase();
  if (s.endsWith(".NS")) return "NSE";
  if (s.endsWith(".BO")) return "BSE";
  return null;
}

function heldDays(row: SaleRow): number | null {
  if (!row.buyDate || !row.sellDate) return null;
  const b = new Date(row.buyDate + "T00:00:00").getTime();
  const s = new Date(row.sellDate + "T00:00:00").getTime();
  if (isNaN(b) || isNaN(s)) return null;
  return Math.max(0, Math.floor((s - b) / 86_400_000));
}

function computeRow(row: SaleRow) {
  const qty = num(row.quantity);
  const buy = num(row.buyPrice);
  const sell = num(row.sellPrice);
  const cost = qty * buy;
  const proceeds = qty * sell;
  const realized = proceeds - cost;
  return {
    qty,
    buy,
    sell,
    cost,
    proceeds,
    realized,
    realizedPct: cost !== 0 ? (realized / cost) * 100 : null,
  };
}

function displayValue(row: SaleRow, key: ColKey): string {
  const c = computeRow(row);
  const ccy = saleCurrency(row);
  switch (key) {
    case "symbol":
      return row.symbol;
    case "name":
      return row.name;
    case "quantity":
      return fmtQty(c.qty);
    case "buyPrice":
      return fmtMoney(c.buy, ccy);
    case "sellPrice":
      return fmtMoney(c.sell, ccy);
    case "buyDate":
      return formatDateDisplay(row.buyDate);
    case "sellDate":
      return formatDateDisplay(row.sellDate);
    case "held": {
      const d = heldDays(row);
      return d === null ? "" : d >= 365 ? `${(d / 365).toFixed(1)} yr` : `${d} d`;
    }
    case "cost":
      return fmtMoney(c.cost, ccy);
    case "proceeds":
      return fmtMoney(c.proceeds, ccy);
    case "realized":
      return fmtMoney(c.realized, ccy);
    case "realizedPct":
      return fmtPct(c.realizedPct);
    case "notes":
      return row.notes;
  }
}

/** Build export data for a set of sales (used by the workbook exporter). */
export function buildSoldSheetData(rows: SaleRow[], name: string): SheetData {
  const body = rows
    .filter((r) => r.symbol.trim())
    .map((r) => COLS.map((c) => displayValue(r, c.key)));

  const sub: Record<string, { cost: number; proceeds: number; realized: number; n: number }> = {};
  for (const r of rows) {
    if (!r.symbol.trim()) continue;
    const c = computeRow(r);
    const ccy = saleCurrency(r);
    const s = (sub[ccy] ??= { cost: 0, proceeds: 0, realized: 0, n: 0 });
    s.cost += c.cost;
    s.proceeds += c.proceeds;
    s.realized += c.realized;
    s.n++;
  }
  const totals = Object.entries(sub).map(([ccy, s]) => [
    `TOTAL (${ccy})`,
    `${s.n} sale(s)`,
    "", "", "", "", "", "",
    fmtMoney(s.cost, ccy),
    fmtMoney(s.proceeds, ccy),
    fmtMoney(s.realized, ccy),
    fmtPct(s.cost !== 0 ? (s.realized / s.cost) * 100 : null),
    "",
  ]);

  return { name, headers: COLS.map((c) => c.label), rows: body, totals };
}

/* ---------- Component ---------- */

export default function SoldSection({
  market,
  rows,
  setRows,
  onRestore,
  lookupHolding,
  accent,
}: {
  market: "USD" | "INR";
  /** Sales belonging to this market only. */
  rows: SaleRow[];
  setRows: React.Dispatch<React.SetStateAction<SaleRow[]>>;
  /** Put shares back into the holdings table above. */
  onRestore?: (sale: SaleRow) => Promise<boolean>;
  /** Current open position for a symbol, used to preview the merge. */
  lookupHolding?: (symbol: string) => { quantity: number; buyPrice: number } | null;
  accent: { bar: string; text: string; head: string; rowSel: string };
}) {
  const [collapsed, setCollapsed] = useState(false);
  /** Ids of selected sale rows (rows are selectable, not editable). */
  const [selected, setSelected] = useState<Set<number>>(new Set());
  /** Last row clicked, used as the anchor for shift-click ranges. */
  const [lastClicked, setLastClicked] = useState<number | null>(null);
  const [note, setNote] = useState("");
  // Sort by any column, and filter by realized gain / loss.
  const [sortBy, setSortBy] = useState<{ key: ColKey; dir: "asc" | "desc" } | null>(
    null
  );
  const [plFilter, setPlFilter] = useState<"all" | "gain" | "loss">("all");
  const [order, setOrder] = useState<ColKey[]>(COLS.map((c) => c.key));
  const [dragCol, setDragCol] = useState<ColKey | null>(null);
  const [dropCol, setDropCol] = useState<ColKey | null>(null);
  const ccy = market;

  /**
   * Width for the Symbol column: longest ticker + NSE/BSE badge + the
   * inline ↩ / 🗑 action buttons that live in this cell.
   */
  const symbolWidth = useMemo(() => {
    const CHAR_W = 7.1;
    const PADDING = 14;
    const BADGE_W = 30;
    const ACTIONS_W = 46; // ↩ and 🗑 buttons incl. gaps
    const MIN = 140;
    const MAX = 260;

    let longest = "Symbol".length;
    let needsBadge = false;
    for (const r of rows) {
      const symbol = r.symbol.trim();
      if (!symbol) continue;
      if (symbol.length > longest) longest = symbol.length;
      if (exchangeOf(symbol)) needsBadge = true;
    }
    const w =
      Math.ceil(longest * CHAR_W) +
      PADDING +
      ACTIONS_W +
      (needsBadge ? BADGE_W : 0);
    return Math.min(MAX, Math.max(MIN, w));
  }, [rows]);

  /** Columns in the user's chosen order (Symbol stays pinned first). */
  const cols = useMemo(() => {
    const byKey = new Map(
      COLS.map((c) => [
        c.key,
        c.key === "symbol" ? { ...c, width: symbolWidth } : c,
      ])
    );
    const out = order.map((k) => byKey.get(k)).filter((c): c is ColDef => !!c);
    for (const c of COLS)
      if (!order.includes(c.key)) out.push(byKey.get(c.key) ?? c);
    const si = out.findIndex((c) => c.key === "symbol");
    if (si > 0) out.unshift(out.splice(si, 1)[0]);
    return out;
  }, [order, symbolWidth]);

  const toggleSort = useCallback((key: ColKey) => {
    setSortBy((cur) => {
      if (!cur || cur.key !== key) return { key, dir: "asc" };
      if (cur.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }, []);

  const moveColumn = useCallback((from: ColKey, to: ColKey) => {
    if (from === to) return;
    setOrder((cur) => {
      const base = cur.length ? [...cur] : COLS.map((c) => c.key);
      const fi = base.indexOf(from);
      const ti = base.indexOf(to);
      if (fi < 1 || ti < 1) return base;
      const [m] = base.splice(fi, 1);
      base.splice(ti, 0, m);
      return base;
    });
  }, []);
  const sectionRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef<SaleRow[]>([]);
  // Pending return, driving the single-window return dialog.
  const [returnReq, setReturnReq] = useState<ReturnRequest | null>(null);
  const returnReqRef = useRef<ReturnRequest | null>(null);
  returnReqRef.current = returnReq;

  /**
   * Run an update while holding the surrounding scroll position steady.
   * Restoring shares changes the height of both tables, which would
   * otherwise bounce the view back up to the holdings grid.
   */
  const keepScroll = useCallback(async (fn: () => Promise<void> | void) => {
    let scroller: HTMLElement | null = sectionRef.current?.parentElement ?? null;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    const top = scroller?.scrollTop ?? 0;
    await fn();
    if (scroller) {
      requestAnimationFrame(() => {
        scroller.scrollTop = top;
      });
    }
  }, []);

  /** Rows after the gain/loss filter and column sort. */
  const shown = useMemo(() => {
    const filtered = rows.filter((r) => {
      if (!r.symbol.trim()) return true;
      if (plFilter === "all") return true;
      const v = computeRow(r).realized;
      return plFilter === "gain" ? v > 0 : v < 0;
    });
    if (!sortBy) return filtered;

    const val = (row: SaleRow): number | string | null => {
      if (!row.symbol.trim()) return null;
      const c = computeRow(row);
      switch (sortBy.key) {
        case "symbol":
          return row.symbol.toUpperCase();
        case "name":
          return row.name.toUpperCase();
        case "quantity":
          return c.qty;
        case "buyPrice":
          return c.buy;
        case "sellPrice":
          return c.sell;
        case "buyDate":
          return row.buyDate ?? null;
        case "sellDate":
          return row.sellDate ?? null;
        case "held":
          return heldDays(row);
        case "cost":
          return c.cost;
        case "proceeds":
          return c.proceeds;
        case "realized":
          return c.realized;
        case "realizedPct":
          return c.realizedPct;
        case "notes":
          return row.notes.toUpperCase();
        default:
          return null;
      }
    };
    const mul = sortBy.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * mul;
      return String(va).localeCompare(String(vb)) * mul;
    });
  }, [rows, plFilter, sortBy]);

  shownRef.current = shown;

  // Drop selections for rows that are no longer visible or were removed.
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(shown.map((r) => r.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [shown]);

  const totals = useMemo(() => {
    let cost = 0;
    let proceeds = 0;
    let realized = 0;
    let wins = 0;
    let n = 0;
    for (const r of shown) {
      if (!r.symbol.trim()) continue;
      const c = computeRow(r);
      cost += c.cost;
      proceeds += c.proceeds;
      realized += c.realized;
      if (c.realized > 0) wins++;
      n++;
    }
    return {
      cost,
      proceeds,
      realized,
      realizedPct: cost !== 0 ? (realized / cost) * 100 : null,
      wins,
      n,
    };
  }, [shown]);

  /* ----- Mutations ----- */

  /**
   * Row selection: plain click selects one, Ctrl/Cmd click toggles, and
   * Shift click extends a contiguous range from the last clicked row.
   */
  const toggleRow = useCallback(
    (id: number, index: number, e: React.MouseEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      setSelected((prev) => {
        const next = new Set(prev);
        if (e.shiftKey && lastClicked !== null) {
          const a = Math.min(lastClicked, index);
          const b = Math.max(lastClicked, index);
          for (let i = a; i <= b; i++) {
            const r = shownRef.current[i];
            if (r) next.add(r.id);
          }
          return next;
        }
        if (mod) {
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }
        // Plain click: select just this row, or clear if it was the only one.
        if (next.size === 1 && next.has(id)) return new Set();
        return new Set([id]);
      });
      setLastClicked(index);
    },
    [lastClicked]
  );

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  /** Summary of the current selection, shown in the header bar. */
  const selStats = useMemo(() => {
    const rowsSel = shown.filter((r) => selected.has(r.id));
    let realized = 0;
    let proceeds = 0;
    for (const r of rowsSel) {
      const c = computeRow(r);
      realized += c.realized;
      proceeds += c.proceeds;
    }
    return { n: rowsSel.length, realized, proceeds, rows: rowsSel };
  }, [shown, selected]);

  /** Discard every selected sale record (shares are not restored). */
  const discardSelected = useCallback(async () => {
    const targets = selStats.rows;
    if (targets.length === 0) return;
    if (
      !window.confirm(
        `Permanently discard ${targets.length} sale record${
          targets.length === 1 ? "" : "s"
        }?\n\nShares will NOT be returned to your portfolio.`
      )
    )
      return;
    const ids = new Set(targets.map((r) => r.id));
    await keepScroll(async () => {
      setRows((prev) => prev.filter((r) => !ids.has(r.id)));
      clearSelection();
      setNote(`Discarded ${targets.length} record(s)`);
      await Promise.all(
        targets.map((r) =>
          fetch(`/api/sales/${r.id}`, { method: "DELETE" }).catch(() => null)
        )
      );
    });
  }, [selStats, setRows, clearSelection, keepScroll]);

  /** Open the return dialog for a sale row. */
  const returnToPortfolio = useCallback(
    (row: SaleRow) => {
      if (!row.symbol.trim()) {
        setRows((prev) => prev.filter((r) => r.id !== row.id));
        void fetch(`/api/sales/${row.id}`, { method: "DELETE" });
        return;
      }
      const open = lookupHolding?.(row.symbol);
      setReturnReq({
        saleId: row.id,
        symbol: row.symbol,
        name: row.name,
        soldQty: num(row.quantity),
        buyPrice: num(row.buyPrice),
        sellPrice: num(row.sellPrice),
        currency: saleCurrency(row),
        buyDate: row.buyDate,
        existingQty: open?.quantity ?? 0,
        existingBuyPrice: open?.buyPrice ?? 0,
      });
    },
    [setRows, lookupHolding]
  );

  /** Commit the return once the dialog is confirmed. */
  const confirmReturn = useCallback(
    async ({ quantity: restoreQty, buyPrice, buyDate }: ReturnResult) => {
      const req = returnReqRef.current;
      if (!req) return;
      setReturnReq(null);
      const row = rows.find((r) => r.id === req.saleId);
      if (!row) return;
      const soldQty = num(row.quantity);

      setNote("Returning shares…");
      await keepScroll(async () => {
        const ok = onRestore
          ? await onRestore({
              ...row,
              quantity: String(restoreQty),
              buyPrice: String(buyPrice),
              buyDate,
            })
          : true;
        if (!ok) {
          setNote("Could not return shares — nothing changed");
          return;
        }
        if (restoreQty < soldQty) {
          const remaining = soldQty - restoreQty;
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id ? { ...r, quantity: String(remaining) } : r
            )
          );
          await fetch(`/api/sales/${row.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ quantity: remaining }),
          });
          setNote(
            `${fmtQty(restoreQty)} ${row.symbol} returned — ${fmtQty(remaining)} still sold`
          );
        } else {
          setRows((prev) => prev.filter((r) => r.id !== row.id));
          await fetch(`/api/sales/${row.id}`, { method: "DELETE" });
          setNote(
            `Sale undone — ${fmtQty(restoreQty)} ${row.symbol} back in portfolio`
          );
        }
      });
    },
    [rows, onRestore, setRows, keepScroll]
  );

  const discard = useCallback(
    async (row: SaleRow) => {
      if (
        row.symbol.trim() &&
        !window.confirm(
          `Permanently discard the ${row.symbol} sale record?\n\nShares will NOT be returned to your portfolio.`
        )
      )
        return;
      await keepScroll(async () => {
        setRows((prev) => prev.filter((r) => r.id !== row.id));
        setNote("Sale record discarded");
        try {
          await fetch(`/api/sales/${row.id}`, { method: "DELETE" });
        } catch {
          setNote("Discard may not have synced");
        }
      });
    },
    [setRows, keepScroll]
  );

  const totalWidth =
    ROW_NUM_W + cols.reduce((a, c) => a + c.width, 0);

  /* ----- Render ----- */

  return (
    <div
      ref={sectionRef}
      className="mt-3 border-t-4 border-[#e2e2e2]"
      style={{ width: totalWidth }}
    >
      {/* Section header */}
      <div
        className={`sticky left-0 flex items-center gap-2 px-2 py-1 text-[11px] text-white ${accent.bar}`}
        style={{ width: "100vw" }}
      >
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="rounded px-1 font-bold hover:bg-white/20"
          title={collapsed ? "Expand" : "Collapse"}
        >
          {collapsed ? "▶" : "▼"}
        </button>
        <span className="font-bold">💤 Inactive Shares</span>
        <span className="rounded bg-white/20 px-1.5 font-semibold">{totals.n}</span>

        {totals.n > 0 && (
          <>
            <span className="ml-2 text-white/70">Realized:</span>
            <span
              className={`font-bold tabular-nums ${
                totals.realized >= 0 ? "text-emerald-200" : "text-rose-200"
              }`}
            >
              {totals.realized >= 0 ? "▲" : "▼"} {fmtMoney(totals.realized, ccy)}
              {totals.realizedPct !== null && ` (${fmtPct(totals.realizedPct)})`}
            </span>
            <span className="ml-2 hidden text-white/70 lg:inline">
              Win rate {Math.round((totals.wins / totals.n) * 100)}% ({totals.wins}/
              {totals.n})
            </span>
          </>
        )}

        {selStats.n > 0 && (
          <span className="ml-2 flex items-center gap-1.5 rounded bg-white/20 px-1.5 py-px">
            <b>{selStats.n} selected</b>
            <span className="text-white/70">·</span>
            <span
              className={`font-bold tabular-nums ${
                selStats.realized >= 0 ? "text-emerald-200" : "text-rose-200"
              }`}
            >
              {fmtMoney(selStats.realized, ccy)}
            </span>
            <button
              onClick={() => void discardSelected()}
              className="rounded border border-white/40 px-1 font-semibold hover:bg-red-500/40"
              title="Discard selected records (shares are not restored)"
            >
              🗑 Discard
            </button>
            <button
              onClick={clearSelection}
              className="rounded px-1 font-semibold hover:bg-white/25"
              title="Clear selection"
            >
              ✕
            </button>
          </span>
        )}

        {/* Realized gain / loss filter */}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <span className="text-white/70">P&amp;L</span>
          <div className="flex overflow-hidden rounded border border-white/40">
            {(
              [
                ["all", "All"],
                ["gain", "▲ Gain"],
                ["loss", "▼ Loss"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setPlFilter(k)}
                className={`px-1.5 font-semibold transition-colors ${
                  plFilter === k
                    ? k === "gain"
                      ? "bg-emerald-600 text-white"
                      : k === "loss"
                        ? "bg-rose-600 text-white"
                        : "bg-white text-slate-700"
                    : "bg-transparent text-white/85 hover:bg-white/20"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          {sortBy && (
            <button
              onClick={() => setSortBy(null)}
              title="Clear sorting"
              className="rounded border border-white/40 px-1.5 font-semibold hover:bg-white/20"
            >
              {cols.find((c) => c.key === sortBy.key)?.label}
              {sortBy.dir === "asc" ? " ↑" : " ↓"} ✕
            </button>
          )}
        </div>
        {note && <span className="shrink-0 pl-2 text-white/80">{note}</span>}
      </div>

      <ReturnDialog
        request={returnReq}
        onCancel={() => setReturnReq(null)}
        onConfirm={confirmReturn}
      />

      {!collapsed && (
        <>
          {rows.length === 0 ? (
            <div className="bg-white px-3 py-3 text-[12px] italic text-slate-400">
              No inactive positions yet. Select a holding above and click 💰 Sell
              to close it — the record appears here.
            </div>
          ) : (
            <>
              {/* Column headers */}
              <div className="flex border-b border-[#c6c6c6] bg-[#efece6]">
                <div
                  className="sticky left-0 z-10 border-r border-[#c6c6c6] bg-[#efece6]"
                  style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W }}
                />

                {cols.map((col, ci) => {
                  const sorted = sortBy?.key === col.key;
                  const isDrag = dragCol === col.key;
                  const isTarget = dropCol === col.key && dragCol !== col.key;
                  return (
                    <div
                      key={col.key}
                      draggable={ci > 0}
                      onDragStart={(e) => {
                        if (ci === 0) return;
                        setDragCol(col.key);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        if (ci === 0 || !dragCol) return;
                        e.preventDefault();
                        if (dropCol !== col.key) setDropCol(col.key);
                      }}
                      onDragLeave={() =>
                        setDropCol((d) => (d === col.key ? null : d))
                      }
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragCol && ci > 0) moveColumn(dragCol, col.key);
                        setDragCol(null);
                        setDropCol(null);
                      }}
                      onDragEnd={() => {
                        setDragCol(null);
                        setDropCol(null);
                      }}
                      onClick={() => toggleSort(col.key)}
                      title={`Click to sort by ${col.label}${
                        ci > 0 ? " · drag to reorder" : ""
                      }`}
                      className={`flex cursor-pointer select-none items-center justify-center gap-0.5 border-r py-0.5 text-[10.5px] font-semibold ${
                        ci === 0
                          ? "sticky z-10 border-r-2 border-[#b8ab8e] bg-[#efece6]"
                          : "border-[#c6c6c6]"
                      } ${
                        sorted
                          ? "bg-[#f0e0c0] text-[#6b4500]"
                          : "text-slate-600 hover:bg-[#e4e0d8]"
                      } ${isDrag ? "opacity-40" : ""} ${
                        isTarget ? "ring-2 ring-inset ring-blue-500" : ""
                      }`}
                      style={{
                        width: col.width,
                        minWidth: col.width,
                        ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                      }}
                    >
                      {ci > 0 && <span className="text-[8px] text-slate-400">⠿</span>}
                      <span className="truncate">{col.label}</span>
                      {!col.editable && (
                        <span className="text-[9px] text-slate-400">ƒ</span>
                      )}
                      <span className={`text-[9px] ${sorted ? "" : "text-slate-300"}`}>
                        {sorted ? (sortBy?.dir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  );
                })}

              </div>

              {/* Rows */}
              {shown.map((row, ri) => {
                const c = computeRow(row);
                const rowCcy = saleCurrency(row);
                const exch = exchangeOf(row.symbol);
                const d = heldDays(row);
                const lt = d !== null && d >= LONG_TERM_DAYS;
                const profit = c.realized >= 0;
                const bg = ri % 2 === 1 ? "bg-[#fbfaf8]" : "bg-white";
                const isSel = selected.has(row.id);
                return (
                  <div
                    key={row.id}
                    onClick={(e) => toggleRow(row.id, ri, e)}
                    className={`group flex cursor-pointer border-b border-[#e8e6e2] ${
                      isSel ? "bg-[#fdf0d5]" : bg
                    } hover:bg-[#fdf6ea]`}
                  >
                    <div
                      className={`sticky left-0 z-10 flex items-center justify-center border-r border-[#c6c6c6] text-[10px] font-semibold ${
                        isSel
                          ? "bg-[#f0e0c0] text-[#6b4500]"
                          : "bg-[#efece6] text-slate-500"
                      }`}
                      style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W }}
                    >
                      {ri + 1}
                    </div>
                    {cols.map((col, ci) => {
                      const text = displayValue(row, col.key);
                      let cls = "text-slate-700";
                      if (col.key === "realized" || col.key === "realizedPct")
                        cls = profit
                          ? "text-emerald-700 font-semibold"
                          : "text-red-600 font-semibold";
                      else if (col.key === "symbol") cls = "font-semibold text-[#6b4500]";
                      const frozen = ci === 0;
                      const cellBg = isSel ? "bg-[#fdf0d5]" : bg;
                      return (
                        <div
                          key={col.key}
                          className={`flex select-none items-center px-1.5 text-[11.5px] tabular-nums ${
                            frozen
                              ? `sticky z-10 border-r-2 border-[#b8ab8e] ${cellBg}`
                              : "border-r border-[#e8e6e2]"
                          } ${col.align === "right" ? "justify-end" : "justify-start"} ${cls} ${
                            !frozen && !col.editable && !isSel ? "bg-[#faf8f4]" : ""
                          }`}
                          style={{
                            width: col.width,
                            minWidth: col.width,
                            height: 24,
                            ...(frozen ? { left: ROW_NUM_W } : {}),
                          }}
                        >
                          <span className="truncate">{text}</span>
                          {col.key === "symbol" && exch && (
                            <span className="ml-1 shrink-0 rounded bg-orange-100 px-1 text-[9px] font-bold leading-4 text-orange-700">
                              {exch}
                            </span>
                          )}
                          {/* Row actions live inside the frozen Symbol cell */}
                          {col.key === "symbol" && (
                            <span
                              onClick={(e) => e.stopPropagation()}
                              className="ml-auto flex shrink-0 items-center gap-1 pl-1"
                            >
                              <button
                                onClick={() => returnToPortfolio(row)}
                                title="Return shares to this portfolio (full or partial)"
                                className="rounded border border-[#217346] bg-[#eaf5ef] px-1 text-[9px] font-semibold leading-4 text-[#0f5132] hover:bg-[#d9ede2]"
                              >
                                ↩
                              </button>
                              <button
                                onClick={() => discard(row)}
                                title="Discard this record without restoring shares"
                                className="rounded border border-slate-300 px-1 text-[9px] leading-4 text-slate-500 hover:border-red-400 hover:bg-red-50 hover:text-red-600"
                              >
                                🗑
                              </button>
                            </span>
                          )}
                          {col.key === "held" && d !== null && (
                            <span
                              className={`ml-1 shrink-0 rounded px-1 text-[9px] font-bold leading-4 ${
                                lt
                                  ? "bg-[#217346] text-white"
                                  : "bg-slate-200 text-slate-600"
                              }`}
                              title={
                                lt
                                  ? `Long-term: held ${d} days`
                                  : `Short-term: held ${d} days`
                              }
                            >
                              {lt ? "LT" : "ST"}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Totals */}
              <div className="flex border-t-2 border-[#8a5a00] bg-[#f7ebd6] font-semibold">
                <div
                  className="sticky left-0 z-10 flex items-center justify-center border-r border-[#c6c6c6] bg-[#f0e0c0] text-[10px] text-[#6b4500]"
                  style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W, height: 24 }}
                >
                  Σ
                </div>

                {cols.map((col, ci) => {
                  let text = "";
                  let cls = "text-[#6b4500]";
                  if (col.key === "symbol") text = "TOTAL";
                  else if (col.key === "name") {
                    text = `${totals.n} sale${totals.n === 1 ? "" : "s"}, in ${ccy}`;
                    cls = "text-[#6b4500] font-normal text-[10.5px]";
                  } else if (col.key === "cost") text = fmtMoney(totals.cost, ccy);
                  else if (col.key === "proceeds") text = fmtMoney(totals.proceeds, ccy);
                  else if (col.key === "realized") {
                    text = fmtMoney(totals.realized, ccy);
                    cls = totals.realized < 0 ? "text-red-600" : "text-emerald-700";
                  } else if (col.key === "realizedPct") {
                    text = fmtPct(totals.realizedPct);
                    cls =
                      totals.realizedPct !== null && totals.realizedPct < 0
                        ? "text-red-600"
                        : "text-emerald-700";
                  }
                  return (
                    <div
                      key={col.key}
                      className={`flex items-center px-1.5 text-[11.5px] tabular-nums ${
                        ci === 0
                          ? "sticky z-10 border-r-2 border-[#b8ab8e] bg-[#f7ebd6]"
                          : "border-r border-[#f0e0c0]"
                      } ${col.align === "right" ? "justify-end" : "justify-start"} ${cls}`}
                      style={{
                        width: col.width,
                        minWidth: col.width,
                        height: 24,
                        ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                      }}
                    >
                      <span className="truncate">{text}</span>
                    </div>
                  );
                })}

              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
