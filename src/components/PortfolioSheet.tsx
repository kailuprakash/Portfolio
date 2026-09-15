"use client";

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SaleRow as SoldRecord } from "./SoldSection";
import type { ExportFormat, SheetData } from "@/lib/export";
import ColumnSettings from "./ColumnSettings";
import SellDialog, { type SellResult } from "./SellDialog";
import {
  BUILTIN_META,
  colLetter,
  defaultConfig,
  normaliseConfig,
  type BuiltinKey,
  type SheetConfig,
} from "@/lib/columns";

/* ---------- Types ---------- */

type HoldingRow = {
  id: number;
  symbol: string;
  name: string;
  quantity: string;
  buyPrice: string;
  buyDate: string | null;
  notes: string;
  custom?: Record<string, string> | null;
};

type Quote = {
  symbol: string;
  resolvedSymbol?: string;
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  currency: string | null;
  shortName: string | null;
  marketTime: number | null;
  error?: string;
};

/** Tooltip text for a live-price cell: resolved listing + quote time. */
function quoteTooltip(quote: Quote | undefined): string | undefined {
  if (!quote || quote.price === null) return undefined;
  const parts: string[] = [];
  if (quote.resolvedSymbol) {
    const ex = quote.resolvedSymbol.endsWith(".NS")
      ? " (NSE)"
      : quote.resolvedSymbol.endsWith(".BO")
        ? " (BSE)"
        : "";
    parts.push(`Quote: ${quote.resolvedSymbol}${ex}`);
  }
  if (quote.marketTime) {
    parts.push(`as of ${new Date(quote.marketTime * 1000).toLocaleString()}`);
  }
  if (quote.resolvedSymbol?.endsWith(".NS")) {
    parts.push("Tip: use SYMBOL.BO for the BSE listing");
  }
  return parts.length ? parts.join(" · ") : undefined;
}

/** Yahoo symbol for the live USD → INR exchange rate. */
const FX_SYMBOL = "USDINR=X";

type BaseCcy = "USD" | "INR";

/** Performance filter: everything, only gainers, or only losers. */
type PerfFilter = "all" | "gain" | "loss";

/** Sort state: any column key, ascending or descending. */
type SortState = { key: ColKey; dir: "asc" | "desc" } | null;

type ColKey = BuiltinKey | string;

type ColDef = {
  key: ColKey;
  letter: string;
  label: string;
  width: number;
  editable: boolean;
  align: "left" | "right";
  numeric?: boolean;
  /** Set for user-defined columns; values live in row.custom */
  custom?: boolean;
};


const ROW_NUM_W = 44;

/* ---------- Formatting helpers ---------- */

const moneyFmtCache = new Map<string, Intl.NumberFormat>();

function moneyFmt(ccy: string): Intl.NumberFormat {
  let f = moneyFmtCache.get(ccy);
  if (!f) {
    try {
      // en-IN gives Indian digit grouping for rupees: ₹1,23,456.78
      f = new Intl.NumberFormat(ccy === "INR" ? "en-IN" : "en-US", {
        style: "currency",
        currency: ccy,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    } catch {
      f = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    }
    moneyFmtCache.set(ccy, f);
  }
  return f;
}

function fmtMoney(v: number | null | undefined, ccy: string = "USD"): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  return moneyFmt(ccy).format(v);
}

/** Currency of a holding: from the live quote, else inferred from suffix. */
function currencyOf(row: HoldingRow, quote: Quote | undefined): string {
  if (quote?.currency) return quote.currency;
  const s = row.symbol.toUpperCase();
  if (s.endsWith(".NS") || s.endsWith(".BO")) return "INR";
  return "USD";
}

/**
 * Normalise a typed ticker for the sheet's market. On the India tab a bare
 * symbol gets the NSE suffix so RELIANCE becomes RELIANCE.NS.
 */
function normaliseSymbol(raw: string, market: BaseCcy): string {
  const s = raw.trim().toUpperCase();
  if (!s) return s;
  if (market !== "INR") return s;
  if (s.includes(".") || s.includes("=") || s.includes("-")) return s;
  return `${s}.NS`;
}

/** Exchange badge for a symbol (NSE / BSE for Indian listings). */
function exchangeOf(symbol: string, quote: Quote | undefined): string | null {
  const s = (quote?.resolvedSymbol ?? symbol).toUpperCase();
  if (s.endsWith(".NS")) return "NSE";
  if (s.endsWith(".BO")) return "BSE";
  return null;
}

/**
 * Long-term holding: bought more than 1 year ago (365 days). This is the
 * long-term capital gains threshold for listed equity in both the US and
 * India, so it works for both markets.
 */
const LONG_TERM_DAYS = 365;

function isLongTerm(buyDate: string | null): boolean {
  if (!buyDate) return false;
  const d = new Date(buyDate + "T00:00:00");
  if (isNaN(d.getTime())) return false;
  return Date.now() - d.getTime() >= LONG_TERM_DAYS * 24 * 60 * 60 * 1000;
}

/** Days held, for the tooltip on long-term rows. */
function daysHeld(buyDate: string | null): number | null {
  if (!buyDate) return null;
  const d = new Date(buyDate + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (24 * 60 * 60 * 1000));
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtQty(v: number): string {
  if (!Number.isFinite(v)) return "";
  return v % 1 === 0
    ? v.toLocaleString("en-US")
    : v.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function num(s: string | null | undefined): number {
  const n = parseFloat(String(s ?? "").replace(/[$,%\s,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/* ---------- Derived cell values ---------- */

function computeRow(row: HoldingRow, quote: Quote | undefined) {
  const qty = num(row.quantity);
  const buy = num(row.buyPrice);
  const costBasis = qty * buy;
  const price = quote?.price ?? null;
  const marketValue = price !== null ? qty * price : null;
  const gain = marketValue !== null ? marketValue - costBasis : null;
  const gainPct =
    gain !== null && costBasis !== 0 ? (gain / costBasis) * 100 : null;
  return {
    qty,
    buy,
    costBasis,
    price,
    dayChangePct: quote?.changePercent ?? null,
    marketValue,
    gain,
    gainPct,
  };
}

function displayValue(row: HoldingRow, quote: Quote | undefined, key: ColKey): string {
  // User-defined field: value lives in the row's custom blob.
  if (!(key in BUILTIN_META)) return row.custom?.[key] ?? "";
  const c = computeRow(row, quote);
  const ccy = currencyOf(row, quote);
  switch (key) {
    case "symbol":
      return row.symbol;
    case "name":
      return row.name || quote?.shortName || "";
    case "quantity":
      return row.symbol || num(row.quantity) !== 0 ? fmtQty(c.qty) : "";
    case "buyPrice":
      return row.symbol || num(row.buyPrice) !== 0 ? fmtMoney(c.buy, ccy) : "";
    case "buyDate":
      return row.buyDate ?? "";
    case "held": {
      const d = daysHeld(row.buyDate);
      if (d === null) return "";
      return d >= 365 ? `${(d / 365).toFixed(1)} yr` : `${d} d`;
    }
    case "costBasis":
      return row.symbol ? fmtMoney(c.costBasis, ccy) : "";
    case "livePrice":
      return quote?.error ? "N/A" : fmtMoney(c.price, ccy);
    case "dayChangePct":
      return fmtPct(c.dayChangePct);
    case "marketValue":
      return fmtMoney(c.marketValue, ccy);
    case "gain":
      return fmtMoney(c.gain, ccy);
    case "gainPct":
      return fmtPct(c.gainPct);
    case "notes":
      return row.notes;
    default:
      return "";
  }
}

function rawEditValue(row: HoldingRow, key: ColKey): string {
  if (!(key in BUILTIN_META)) return row.custom?.[key] ?? "";
  switch (key) {
    case "symbol":
      return row.symbol;
    case "name":
      return row.name;
    case "quantity":
      return num(row.quantity) === 0 ? "" : String(num(row.quantity));
    case "buyPrice":
      return num(row.buyPrice) === 0 ? "" : String(num(row.buyPrice));
    case "buyDate":
      return row.buyDate ?? "";
    case "notes":
      return row.notes;
    default:
      return "";
  }
}

/** Excel-style formula hint for a computed column, using live letters. */
function formulaHint(key: ColKey, cols: ColDef[], rowNo: number): string {
  const L = (k: ColKey) => {
    const c = cols.find((x) => x.key === k);
    return c ? `${c.letter}${rowNo}` : "—";
  };
  switch (key) {
    case "held":
      return `=TODAY()-${L("buyDate")}  →  `;
    case "costBasis":
      return `=${L("quantity")}*${L("buyPrice")}  →  `;
    case "marketValue":
      return `=${L("quantity")}*${L("livePrice")}  →  `;
    case "gain":
      return `=${L("marketValue")}-${L("costBasis")}  →  `;
    case "gainPct":
      return `=${L("gain")}/${L("costBasis")}  →  `;
    case "livePrice":
      return "=LIVE_PRICE()  →  ";
    case "dayChangePct":
      return "=DAY_CHANGE()  →  ";
    default:
      return "";
  }
}

/* ---------- Header stat card ---------- */

function StatCard({
  label,
  value,
  sub,
  badge,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub?: string;
  badge?: string;
  tone?: "up" | "down" | "neutral";
}) {
  const toneCls =
    tone === "up"
      ? "text-emerald-300"
      : tone === "down"
        ? "text-rose-300"
        : "text-white";
  const badgeCls =
    tone === "up"
      ? "bg-emerald-400/20 text-emerald-200"
      : tone === "down"
        ? "bg-rose-400/20 text-rose-200"
        : "bg-white/15 text-white/90";
  return (
    <div className="min-w-0 flex-1 rounded border border-white/15 bg-white/10 px-1.5 py-0.5 text-right leading-tight backdrop-blur-sm transition-colors hover:bg-white/15">
      <div className="truncate text-[8px] font-semibold uppercase tracking-wide text-white/65">
        {label}
      </div>
      <div className="flex items-baseline justify-end gap-1">
        <span className={`truncate text-[12px] font-bold tabular-nums ${toneCls}`}>
          {tone === "up" ? "▲" : tone === "down" ? "▼" : ""}
          {value}
        </span>
        {badge && (
          <span
            className={`shrink-0 rounded px-0.5 text-[8px] font-bold tabular-nums ${badgeCls}`}
          >
            {badge}
          </span>
        )}
      </div>
      {sub && (
        <div className="hidden truncate text-[8px] tabular-nums text-white/60 2xl:block">
          {sub}
        </div>
      )}
    </div>
  );
}

/** Three-way gain / loss / all toggle used in the filter bar. */
function FilterGroup({
  label,
  value,
  onChange,
  accent,
}: {
  label: string;
  value: PerfFilter;
  onChange: (v: PerfFilter) => void;
  accent: { active: string; pill: string };
}) {
  const opts: { key: PerfFilter; text: string; cls: string }[] = [
    { key: "all", text: "All", cls: accent.active },
    { key: "gain", text: "▲ Gain", cls: "bg-emerald-600 text-white" },
    { key: "loss", text: "▼ Loss", cls: "bg-rose-600 text-white" },
  ];
  return (
    <div className="flex shrink-0 items-center gap-1">
      <span className="font-semibold text-slate-500">{label}</span>
      <div className="flex overflow-hidden rounded border border-slate-300">
        {opts.map((o) => (
          <button
            key={o.key}
            onClick={() => onChange(o.key)}
            title={`${label}: ${o.text}`}
            className={`px-1.5 py-0.5 font-semibold transition-colors ${
              value === o.key
                ? o.cls
                : "bg-white text-slate-600 hover:bg-slate-100"
            }`}
          >
            {o.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Main component ---------- */

export default function PortfolioSheet({
  market,
  tabBar,
  onSold,
  onCountChange,
  onFxChange,
  renderSoldSection,
  soldCount = 0,
  onExport,
  registerExportData,
  onImport,
  reloadKey = 0,
}: {
  /** Which market this sheet manages. Each tab is fully independent. */
  market: BaseCcy;
  tabBar?: ReactNode;
  onSold?: (sale: SoldRecord) => void;
  onCountChange?: (n: number) => void;
  onFxChange?: (fx: number | null) => void;
  /** Renders the sold-shares table beneath this portfolio's grid. */
  renderSoldSection?: (
    restore: (sale: SoldRecord) => Promise<boolean>,
    lookupHolding: (
      symbol: string
    ) => { quantity: number; buyPrice: number } | null
  ) => ReactNode;
  /** How many closed trades this market has (for the status bar). */
  soldCount?: number;
  /** Export the whole workbook (both sheets). */
  onExport?: (format: ExportFormat) => void;
  /** Register this sheet's export-data provider with the workbook. */
  registerExportData?: (fn: () => SheetData) => void;
  /** Open the workbook import dialog. */
  onImport?: () => void;
  /** Bump to force a reload of holdings (e.g. after an import). */
  reloadKey?: number;
}) {
  const [rows, setRows] = useState<HoldingRow[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  /** Anchor of a multi-cell range; null when only one cell is selected. */
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const [dragSel, setDragSel] = useState(false);
  const [clipNote, setClipNote] = useState("");
  const [editing, setEditing] = useState<{ r: number; c: number; value: string } | null>(null);
  const [status, setStatus] = useState<string>("Ready");
  // This sheet shows exactly one market; the tab decides which.
  const baseCcy: BaseCcy = market;
  const isIndia = market === "INR";

  // Per-market column layout, loaded from the server and saved on change.
  const [config, setConfig] = useState<SheetConfig>(defaultConfig);
  const [colsOpen, setColsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/settings/${market}`);
        if (res.ok && !cancelled) setConfig(normaliseConfig(await res.json()));
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [market]);

  const saveConfig = useCallback(
    async (next: SheetConfig) => {
      setConfig(next);
      try {
        await fetch(`/api/settings/${market}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        });
        setStatus("Column layout saved");
      } catch {
        setStatus("Could not save column layout");
      }
    },
    [market]
  );

  /** Cycle a column through ascending → descending → unsorted. */
  const toggleSort = useCallback((key: ColKey) => {
    setSortBy((cur) => {
      if (!cur || cur.key !== key) return { key, dir: "asc" };
      if (cur.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }, []);

  /** Move a dragged column to the position of the column it was dropped on. */
  const moveColumn = useCallback(
    (from: ColKey, to: ColKey) => {
      if (from === to) return;
      setConfig((cur) => {
        const builtinKeys = cur.columns.map((c) => c.key as ColKey);
        const customKeys = cur.custom.map((c) => c.id as ColKey);
        const fromBuiltin = builtinKeys.includes(from);
        const toBuiltin = builtinKeys.includes(to);
        // Reordering only happens within the same group (built-ins or custom).
        if (fromBuiltin !== toBuiltin) return cur;

        let next: SheetConfig;
        if (fromBuiltin) {
          const cols = [...cur.columns];
          const fi = cols.findIndex((c) => c.key === from);
          const ti = cols.findIndex((c) => c.key === to);
          if (fi < 1 || ti < 1) return cur; // Symbol stays pinned first
          const [moved] = cols.splice(fi, 1);
          cols.splice(ti, 0, moved);
          next = { ...cur, columns: cols };
        } else {
          const cs = [...cur.custom];
          const fi = cs.findIndex((c) => c.id === from);
          const ti = cs.findIndex((c) => c.id === to);
          if (fi < 0 || ti < 0) return cur;
          const [moved] = cs.splice(fi, 1);
          cs.splice(ti, 0, moved);
          next = { ...cur, custom: cs };
        }
        // Persist the new order for this market.
        void fetch(`/api/settings/${market}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        }).catch(() => {});
        return next;
      });
      setStatus("Column order updated");
    },
    [market]
  );

  /** Visible columns for this sheet, in the user's chosen order. */
  const COLS: ColDef[] = useMemo(() => {
    const out: ColDef[] = [];
    for (const c of config.columns) {
      if (!c.visible) continue;
      const meta = BUILTIN_META[c.key];
      out.push({
        key: c.key,
        letter: "",
        label: c.label ?? meta.label,
        width: c.width,
        editable: meta.editable,
        align: meta.align,
      });
    }
    for (const c of config.custom) {
      out.push({
        key: c.id,
        letter: "",
        label: c.label,
        width: c.width,
        editable: true,
        align: c.type === "number" ? "right" : "left",
        custom: true,
      });
    }
    return out.map((c, i) => ({ ...c, letter: colLetter(i) }));
  }, [config]);

  // Pending sell, driving the single-window sell dialog.
  const [sellReq, setSellReq] = useState<{
    rowId: number;
    symbol: string;
    name: string;
    owned: number;
    buyPrice: number;
    currency: string;
    livePrice: number | null;
  } | null>(null);
  const sellReqRef = useRef(sellReq);
  sellReqRef.current = sellReq;

  // Column drag-and-drop reordering state.
  const [dragCol, setDragCol] = useState<ColKey | null>(null);
  const [dropCol, setDropCol] = useState<ColKey | null>(null);

  // Performance filters (combinable) + sort.

  const [dayFilter, setDayFilter] = useState<PerfFilter>("all");
  const [totalFilter, setTotalFilter] = useState<PerfFilter>("all");
  const [sortBy, setSortBy] = useState<SortState>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HoldingRow[]>(rows);
  rowsRef.current = rows;

  // Rows visible under the current market filter. Blank rows (no symbol yet)
  // are always shown so a freshly added row never disappears.
  const visibleRows = useMemo(() => {
    const inMarket = rows.filter((row) => {
      if (!row.symbol.trim()) return true;
      const q = quotes[row.symbol.toUpperCase()];
      const ccy = currencyOf(row, q) === "INR" ? "INR" : "USD";
      return ccy === market;
    });

    // Apply performance filters. Blank rows always pass so a freshly added
    // row never disappears while you are typing its ticker.
    const matches = (v: number | null, f: PerfFilter): boolean => {
      if (f === "all") return true;
      if (v === null) return false;
      return f === "gain" ? v > 0 : v < 0;
    };

    const filtered = inMarket.filter((row) => {
      if (!row.symbol.trim()) return true;
      if (dayFilter === "all" && totalFilter === "all") return true;
      const q = quotes[row.symbol.toUpperCase()];
      const c = computeRow(row, q);
      return (
        matches(c.dayChangePct, dayFilter) && matches(c.gain, totalFilter)
      );
    });

    if (!sortBy) return filtered;

    // Comparable value for any column: numbers sort numerically, dates
    // chronologically, everything else alphabetically.
    const sortValue = (row: HoldingRow): number | string | null => {
      if (!row.symbol.trim()) return null; // blank rows sink to the bottom
      const q = quotes[row.symbol.toUpperCase()];
      const c = computeRow(row, q);
      switch (sortBy.key) {
        case "symbol":
          return row.symbol.toUpperCase();
        case "name":
          return (row.name || q?.shortName || "").toUpperCase();
        case "quantity":
          return c.qty;
        case "buyPrice":
          return c.buy;
        case "buyDate":
          return row.buyDate ?? null;
        case "held":
          return daysHeld(row.buyDate);
        case "costBasis":
          return c.costBasis;
        case "livePrice":
          return c.price;
        case "dayChangePct":
          return c.dayChangePct;
        case "marketValue":
          return c.marketValue;
        case "gain":
          return c.gain;
        case "gainPct":
          return c.gainPct;
        case "notes":
          return row.notes.toUpperCase();
        default: {
          // Custom field: use its declared type.
          const def = config.custom.find((x) => x.id === sortBy.key);
          const raw = row.custom?.[sortBy.key] ?? "";
          if (!raw) return null;
          if (def?.type === "number") {
            const n = num(raw);
            return Number.isFinite(n) ? n : null;
          }
          return raw.toUpperCase();
        }
      }
    };

    const mul = sortBy.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = sortValue(a);
      const vb = sortValue(b);
      // Nulls and blanks always sink, regardless of direction.
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === "number" && typeof vb === "number") {
        return (va - vb) * mul;
      }
      return String(va).localeCompare(String(vb)) * mul;
    });
  }, [rows, quotes, market, dayFilter, totalFilter, sortBy, config.custom]);

  const visibleRef = useRef<HoldingRow[]>(visibleRows);
  visibleRef.current = visibleRows;

  // Keep selection in bounds when the filter changes the visible row count.
  useEffect(() => {
    setEditing(null);
    setSel((s) => ({
      r: Math.max(0, Math.min(s.r, Math.max(0, visibleRows.length - 1))),
      c: s.c,
    }));
  }, [market, dayFilter, totalFilter, sortBy, visibleRows.length]);

  // Report holding count up to the workbook (for the tab badge).
  useEffect(() => {
    onCountChange?.(rows.length);
  }, [rows.length, onCountChange]);

  /* ----- Data loading ----- */

  const refreshQuotes = useCallback(async (symbolList?: string[]) => {
    const symbols =
      symbolList ??
      Array.from(
        new Set(rowsRef.current.map((r) => r.symbol.trim()).filter(Boolean))
      );
    if (symbols.length === 0) {
      setLastUpdated(new Date());
      return;
    }
    // Always fetch the USD↔INR rate alongside so mixed US + Indian
    // portfolios can be totaled in a single base currency.
    if (!symbols.includes(FX_SYMBOL)) symbols.push(FX_SYMBOL);
    setRefreshing(true);
    try {
      const res = await fetch(`/api/quotes?symbols=${encodeURIComponent(symbols.join(","))}`);
      if (res.ok) {
        const data = await res.json();
        setQuotes((prev) => ({ ...prev, ...data.quotes }));
        setLastUpdated(new Date());
      }
    } catch {
      setStatus("Could not refresh market prices");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/holdings?market=${market}`);
        const data: HoldingRow[] = res.ok ? await res.json() : [];
        if (cancelled) return;
        setRows(data);
        setLoading(false);
        const symbols = Array.from(
          new Set(data.map((r) => r.symbol.trim()).filter(Boolean))
        );
        if (symbols.length) await refreshQuotes(symbols);
      } catch {
        if (!cancelled) {
          setLoading(false);
          setStatus("Failed to load portfolio");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshQuotes, reloadKey, market]);

  // Auto-refresh prices every 60 seconds.
  useEffect(() => {
    const t = setInterval(() => refreshQuotes(), 60_000);
    return () => clearInterval(t);
  }, [refreshQuotes]);

  /* ----- Mutations ----- */

  const persistCell = useCallback(
    async (rowId: number, key: ColKey, value: string) => {
      const payload: Record<string, unknown> = {};
      if (!(key in BUILTIN_META)) {
        // User-defined field: merge into the row's custom blob.
        const row = rowsRef.current.find((r) => r.id === rowId);
        payload.custom = { ...(row?.custom ?? {}), [key]: value };
      } else if (key === "symbol") payload.symbol = normaliseSymbol(value, market);
      else if (key === "name") payload.name = value;
      else if (key === "quantity") payload.quantity = num(value);
      else if (key === "buyPrice") payload.buyPrice = num(value);
      else if (key === "buyDate") payload.buyDate = value.trim() || null;
      else if (key === "notes") payload.notes = value;
      else return;

      setStatus("Saving…");
      try {
        const res = await fetch(`/api/holdings/${rowId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setStatus(res.ok ? "All changes saved" : "Save failed");
      } catch {
        setStatus("Save failed — check connection");
      }
    },
    [market]
  );

  const commitEdit = useCallback(
    (move: "down" | "up" | "right" | "left" | "stay" = "stay") => {
      setEditing((ed) => {
        if (!ed) return null;
        const col = COLS[ed.c];
        const row = visibleRef.current[ed.r];
        if (row && col.editable) {
          const value = ed.value;
          const key = col.key;
          setRows((prev) =>
            prev.map((r) => {
              if (r.id !== row.id) return r;
              const updated = { ...r };
              if (!(key in BUILTIN_META)) {
                updated.custom = { ...(r.custom ?? {}), [key]: value };
                return updated;
              }
              if (key === "symbol") updated.symbol = normaliseSymbol(value, market);
              else if (key === "name") updated.name = value;
              else if (key === "quantity") updated.quantity = String(num(value));
              else if (key === "buyPrice") updated.buyPrice = String(num(value));
              else if (key === "buyDate") updated.buyDate = value.trim() || null;
              else if (key === "notes") updated.notes = value;
              return updated;
            })
          );
          void persistCell(row.id, key, value);
          if (key === "symbol" && value.trim()) {
            void refreshQuotes([normaliseSymbol(value, market)]);
          }
        }
        return null;
      });
      setSel((s) => {
        const maxR = visibleRef.current.length - 1;
        const maxC = COLS.length - 1;
        let { r, c } = s;
        if (move === "down") r = Math.min(maxR, r + 1);
        if (move === "up") r = Math.max(0, r - 1);
        if (move === "right") c = Math.min(maxC, c + 1);
        if (move === "left") c = Math.max(0, c - 1);
        return { r, c };
      });
      gridRef.current?.focus({ preventScroll: true });
    },
    [persistCell, refreshQuotes, market, COLS]
  );

  const addRow = useCallback(async () => {
    setStatus("Adding row…");
    try {
      const res = await fetch("/api/holdings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          market,
          symbol: "",
          name: "",
          quantity: 0,
          buyPrice: 0,
        }),
      });
      if (res.ok) {
        const row: HoldingRow = await res.json();
        setRows((prev) => [...prev, row]);
        // A blank row is always visible regardless of filter; select it.
        setSel({ r: visibleRef.current.length, c: 0 });
        setStatus("Row added — type a ticker symbol");
      } else {
        setStatus("Failed to add row");
      }
    } catch {
      setStatus("Failed to add row");
    }
  }, [market]);

  const deleteRow = useCallback(async () => {
    const row = visibleRef.current[sel.r];
    if (!row) return;
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    setSel((s) => ({ r: Math.max(0, Math.min(s.r, visibleRef.current.length - 2)), c: s.c }));
    setStatus("Row deleted");
    try {
      await fetch(`/api/holdings/${row.id}`, { method: "DELETE" });
    } catch {
      setStatus("Delete may not have synced");
    }
  }, [sel.r]);

  /**
   * Sell (fully or partially) the selected holding: logs a record on the
   * Sold sheet and reduces/removes the position here.
   */
  /** Open the sell dialog for the selected holding. */
  const sellRow = useCallback(() => {
    const row = visibleRef.current[sel.r];
    if (!row || !row.symbol.trim()) {
      setStatus("Select a holding with a symbol to sell");
      return;
    }
    const q = quotes[row.symbol.toUpperCase()];
    setSellReq({
      rowId: row.id,
      symbol: row.symbol,
      name: row.name || q?.shortName || "",
      owned: num(row.quantity),
      buyPrice: num(row.buyPrice),
      currency: currencyOf(row, q),
      livePrice: q?.price ?? null,
    });
  }, [sel.r, quotes]);

  /** Commit the sale once the dialog is confirmed. */
  const confirmSell = useCallback(
    async ({ quantity: sellQty, sellPrice, sellDate }: SellResult) => {
      const req = sellReqRef.current;
      if (!req) return;
      setSellReq(null);
      const row = rowsRef.current.find((r) => r.id === req.rowId);
      if (!row) return;
      const q = quotes[row.symbol.toUpperCase()];
      const ccy = req.currency;
      const owned = num(row.quantity);

    setStatus("Recording sale…");
    try {
      // Resolve the company name: the row's own name, else the live quote,
      // else fetch it now so the Sold sheet always shows a name.
      let saleName = row.name.trim() || q?.shortName || "";
      if (!saleName) {
        try {
          const nres = await fetch(
            `/api/quotes?symbols=${encodeURIComponent(row.symbol.toUpperCase())}`
          );
          if (nres.ok) {
            const ndata = await nres.json();
            saleName = ndata?.quotes?.[row.symbol.toUpperCase()]?.shortName ?? "";
          }
        } catch {
          /* fall back to empty name */
        }
      }

      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          market,
          symbol: row.symbol,
          name: saleName,
          quantity: sellQty,
          buyPrice: num(row.buyPrice),
          sellPrice,
          currency: ccy,
          buyDate: row.buyDate,
          sellDate,
          notes: row.notes,
        }),
      });
      if (!res.ok) {
        setStatus("Failed to record sale");
        return;
      }
      const sale: SoldRecord = await res.json();
      onSold?.(sale);

      const remaining = owned - sellQty;
      if (remaining > 0) {
        // Partial sale — keep the position with the reduced quantity.
        setRows((prev) =>
          prev.map((r) => (r.id === row.id ? { ...r, quantity: String(remaining) } : r))
        );
        await fetch(`/api/holdings/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quantity: remaining }),
        });
        setStatus(
          `Sold ${fmtQty(sellQty)} ${row.symbol} @ ${fmtMoney(sellPrice, ccy)} — ${fmtQty(remaining)} left.`
        );
      } else {
        // Full exit — remove from holdings.
        setRows((prev) => prev.filter((r) => r.id !== row.id));
        await fetch(`/api/holdings/${row.id}`, { method: "DELETE" });
        setStatus(`Closed ${row.symbol} @ ${fmtMoney(sellPrice, ccy)}.`);
      }
    } catch {
      setStatus("Failed to record sale — check connection");
    }
    },
    [quotes, onSold, market]
  );

  /**
   * Undo a sale: put the shares back into Holdings. If the symbol is still
   * held, merge the quantity and recompute a weighted-average buy price;
   * otherwise re-create the position. Returns true on success.
   */
  const restoreSale = useCallback(async (sale: SoldRecord): Promise<boolean> => {
    const symbol = sale.symbol.trim().toUpperCase();
    if (!symbol) return true; // blank row — nothing to restore
    const qty = num(sale.quantity);
    const buy = num(sale.buyPrice);

    const existing = rowsRef.current.find(
      (r) => r.symbol.trim().toUpperCase() === symbol
    );

    try {
      if (existing) {
        // Merge back into the open position (weighted-average cost).
        const exQty = num(existing.quantity);
        const exBuy = num(existing.buyPrice);
        const newQty = Number((exQty + qty).toFixed(6));
        // Weighted-average cost basis across the existing and restored lots.
        const newBuy =
          newQty > 0
            ? Number(((exQty * exBuy + qty * buy) / newQty).toFixed(4))
            : exBuy || buy;
        const res = await fetch(`/api/holdings/${existing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quantity: newQty, buyPrice: newBuy }),
        });
        if (!res.ok) return false;
        setRows((prev) =>
          prev.map((r) =>
            r.id === existing.id
              ? { ...r, quantity: String(newQty), buyPrice: String(newBuy) }
              : r
          )
        );
      } else {
        // Re-create the closed position.
        const res = await fetch("/api/holdings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            market,
            symbol,
            name: sale.name ?? "",
            quantity: qty,
            buyPrice: buy,
            buyDate: sale.buyDate,
            notes: sale.notes ?? "",
          }),
        });
        if (!res.ok) return false;
        const created: HoldingRow = await res.json();
        setRows((prev) => [...prev, created]);
      }
      void refreshQuotes([symbol]);
      setStatus(`${fmtQty(qty)} ${symbol} returned to your portfolio`);
      return true;
    } catch {
      return false;
    }
  }, [refreshQuotes, market]);

  /** Normalised bounds of the current selection rectangle. */
  const range = useMemo(() => {
    const a = anchor ?? sel;
    return {
      r1: Math.min(a.r, sel.r),
      r2: Math.max(a.r, sel.r),
      c1: Math.min(a.c, sel.c),
      c2: Math.max(a.c, sel.c),
    };
  }, [anchor, sel]);

  const inRange = useCallback(
    (r: number, c: number) =>
      r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2,
    [range]
  );

  const rangeCount =
    (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);

  /** Copy the selected rectangle to the clipboard as TSV (Excel-friendly). */
  const copyRange = useCallback(async () => {
    const lines: string[] = [];
    for (let r = range.r1; r <= range.r2; r++) {
      const row = visibleRef.current[r];
      if (!row) continue;
      const q = quotes[row.symbol.toUpperCase()];
      const cells: string[] = [];
      for (let c = range.c1; c <= range.c2; c++) {
        const col = COLS[c];
        if (!col) continue;
        // Copy raw values for editable cells so round-tripping works;
        // computed cells copy their displayed text.
        cells.push(
          col.editable
            ? rawEditValue(row, col.key)
            : displayValue(row, q, col.key)
        );
      }
      lines.push(cells.join("\t"));
    }
    const tsv = lines.join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
      setClipNote(`Copied ${rangeCount} cell${rangeCount === 1 ? "" : "s"}`);
      setTimeout(() => setClipNote(""), 2000);
    } catch {
      setStatus("Copy failed — clipboard unavailable");
    }
  }, [range, rangeCount, quotes, COLS]);

  /**
   * Paste TSV/CSV from Excel starting at the selected cell. Creates new rows
   * as needed and writes every affected cell to the database.
   */
  const pasteFrom = useCallback(
    async (text: string) => {
      const grid = text
        .replace(/\r\n?/g, "\n")
        .replace(/\n$/, "")
        .split("\n")
        .map((line) => (line.includes("\t") ? line.split("\t") : line.split(/\s*,\s*/)));
      if (grid.length === 0) return;

      const startR = range.r1;
      const startC = range.c1;
      setStatus("Pasting…");

      // Rows that already exist and will be updated in place.
      const targets: (HoldingRow | null)[] = [];
      for (let i = 0; i < grid.length; i++) {
        targets.push(visibleRef.current[startR + i] ?? null);
      }

      // Create any rows the paste needs beyond the end of the sheet.
      const needed = targets.filter((t) => t === null).length;
      const created: HoldingRow[] = [];
      for (let i = 0; i < needed; i++) {
        try {
          const res = await fetch("/api/holdings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              market,
              symbol: "",
              name: "",
              quantity: 0,
              buyPrice: 0,
            }),
          });
          if (res.ok) created.push(await res.json());
        } catch {
          /* stop creating on failure */
        }
      }
      if (created.length) setRows((prev) => [...prev, ...created]);

      let ci = 0;
      const resolved = targets.map((t) => t ?? created[ci++] ?? null);
      const symbolsToQuote: string[] = [];
      const updates: { row: HoldingRow; patch: Record<string, unknown> }[] = [];

      grid.forEach((cells, ri) => {
        const row = resolved[ri];
        if (!row) return;
        const patch: Record<string, unknown> = {};
        const custom: Record<string, string> = { ...(row.custom ?? {}) };
        let touchedCustom = false;

        cells.forEach((raw, cj) => {
          const col = COLS[startC + cj];
          if (!col || !col.editable) return; // skip computed columns
          const value = raw.trim();
          if (!(col.key in BUILTIN_META)) {
            custom[col.key] = value;
            touchedCustom = true;
            return;
          }
          switch (col.key) {
            case "symbol": {
              const sym = normaliseSymbol(value, market);
              patch.symbol = sym;
              if (sym) symbolsToQuote.push(sym);
              break;
            }
            case "name":
              patch.name = value;
              break;
            case "quantity":
              patch.quantity = num(value);
              break;
            case "buyPrice":
              patch.buyPrice = num(value);
              break;
            case "buyDate": {
              const d = value ? new Date(value) : null;
              patch.buyDate =
                value && d && !isNaN(d.getTime())
                  ? d.toISOString().slice(0, 10)
                  : null;
              break;
            }
            case "notes":
              patch.notes = value;
              break;
          }
        });
        if (touchedCustom) patch.custom = custom;
        if (Object.keys(patch).length) updates.push({ row, patch });
      });

      // Optimistic local update.
      setRows((prev) =>
        prev.map((r) => {
          const u = updates.find((x) => x.row.id === r.id);
          if (!u) return r;
          const n = { ...r };
          const p = u.patch;
          if (typeof p.symbol === "string") n.symbol = p.symbol;
          if (typeof p.name === "string") n.name = p.name;
          if (p.quantity !== undefined) n.quantity = String(p.quantity);
          if (p.buyPrice !== undefined) n.buyPrice = String(p.buyPrice);
          if (p.buyDate !== undefined) n.buyDate = p.buyDate as string | null;
          if (typeof p.notes === "string") n.notes = p.notes;
          if (p.custom) n.custom = p.custom as Record<string, string>;
          return n;
        })
      );

      await Promise.all(
        updates.map((u) =>
          fetch(`/api/holdings/${u.row.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(u.patch),
          }).catch(() => null)
        )
      );

      if (symbolsToQuote.length) void refreshQuotes(symbolsToQuote);
      const cellCount = grid.reduce((a, r) => a + r.length, 0);
      setStatus(
        `Pasted ${cellCount} cell${cellCount === 1 ? "" : "s"} into ${
          updates.length
        } row${updates.length === 1 ? "" : "s"}`
      );
    },
    [range, COLS, market, refreshQuotes]
  );

  /** Current open position for a symbol (used by the return dialog). */
  const lookupHolding = useCallback(
    (symbol: string) => {
      const sym = symbol.trim().toUpperCase();
      const r = rowsRef.current.find(
        (x) => x.symbol.trim().toUpperCase() === sym
      );
      return r ? { quantity: num(r.quantity), buyPrice: num(r.buyPrice) } : null;
    },
    []
  );

  /** Provide Holdings data to the workbook-wide exporter. */
  const buildExportData = useCallback((): SheetData => {
    const body = rowsRef.current
      .filter((r) => r.symbol.trim())
      .map((row) => {
        const q = quotes[row.symbol.toUpperCase()];
        return COLS.map((col) => displayValue(row, q, col.key));
      });

    // Per-currency totals so the export mirrors the on-screen Σ rows.
    const sub: Record<string, { cost: number; value: number; n: number }> = {};
    for (const row of rowsRef.current) {
      if (!row.symbol.trim()) continue;
      const q = quotes[row.symbol.toUpperCase()];
      const c = computeRow(row, q);
      const ccy = currencyOf(row, q);
      const s = (sub[ccy] ??= { cost: 0, value: 0, n: 0 });
      s.cost += c.costBasis;
      if (c.marketValue !== null) s.value += c.marketValue;
      s.n++;
    }
    const totalRows = Object.entries(sub).map(([ccy, s]) => {
      const gain = s.value - s.cost;
      return COLS.map((col) => {
        switch (col.key) {
          case "symbol":
            return `TOTAL (${ccy})`;
          case "name":
            return `${s.n} position(s)`;
          case "costBasis":
            return fmtMoney(s.cost, ccy);
          case "marketValue":
            return fmtMoney(s.value, ccy);
          case "gain":
            return fmtMoney(gain, ccy);
          case "gainPct":
            return fmtPct(s.cost !== 0 ? (gain / s.cost) * 100 : null);
          default:
            return "";
        }
      });
    });
    const fx = quotes[FX_SYMBOL]?.price ?? null;
    if (fx) {
      totalRows.push(["FX rate used", `1 USD = ₹${fx.toFixed(2)}`]);
    }

    return {
      name: "Holdings",
      headers: COLS.map((c) => c.label),
      rows: body,
      totals: totalRows,
    };
  }, [quotes, COLS, market]);

  useEffect(() => {
    registerExportData?.(buildExportData);
  }, [registerExportData, buildExportData]);

  /* ----- Keyboard handling on the grid ----- */

  const startEditing = useCallback(
    (r: number, c: number, initial?: string) => {
      const col = COLS[c];
      const row = visibleRef.current[r];
      if (!col?.editable || !row) return;
      setEditing({
        r,
        c,
        value: initial !== undefined ? initial : rawEditValue(row, col.key),
      });
    },
    [COLS]
  );

  const onGridKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (editing) return; // input handles its own keys
      const maxR = visibleRows.length - 1;
      const maxC = COLS.length - 1;
      const { r, c } = sel;
      const mod = e.ctrlKey || e.metaKey;

      /** Move the active cell; Shift keeps the anchor to extend a range. */
      const go = (nr: number, nc: number) => {
        e.preventDefault();
        if (e.shiftKey) setAnchor((a) => a ?? { r, c });
        else setAnchor(null);
        setSel({ r: nr, c: nc });
      };

      // --- Clipboard -------------------------------------------------------
      if (mod && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        void copyRange();
        return;
      }
      if (mod && (e.key === "v" || e.key === "V")) {
        // Let the paste event fire; it carries the clipboard payload.
        return;
      }
      if (mod && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        setAnchor({ r: 0, c: 0 });
        setSel({ r: maxR, c: maxC });
        return;
      }

      // --- Navigation / range extension ------------------------------------
      if (e.key === "ArrowDown") go(Math.min(maxR, r + 1), c);
      else if (e.key === "ArrowUp") go(Math.max(0, r - 1), c);
      else if (e.key === "ArrowRight") go(r, Math.min(maxC, c + 1));
      else if (e.key === "ArrowLeft") go(r, Math.max(0, c - 1));
      else if (e.key === "Home") go(r, 0);
      else if (e.key === "End") go(r, maxC);
      else if (e.key === "Tab") {
        e.preventDefault();
        setAnchor(null);
        setSel({ r, c: e.shiftKey ? Math.max(0, c - 1) : Math.min(maxC, c + 1) });
      } else if (e.key === "Escape") {
        setAnchor(null);
      } else if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        setAnchor(null);
        startEditing(r, c);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        // Clear every editable cell in the selection.
        const cleared: { row: HoldingRow; patch: Record<string, unknown> }[] = [];
        for (let rr = range.r1; rr <= range.r2; rr++) {
          const row = visibleRows[rr];
          if (!row) continue;
          const patch: Record<string, unknown> = {};
          const custom = { ...(row.custom ?? {}) };
          let touched = false;
          for (let cc = range.c1; cc <= range.c2; cc++) {
            const col = COLS[cc];
            if (!col?.editable) continue;
            if (!(col.key in BUILTIN_META)) {
              custom[col.key] = "";
              touched = true;
            } else if (col.key === "symbol") patch.symbol = "";
            else if (col.key === "name") patch.name = "";
            else if (col.key === "quantity") patch.quantity = 0;
            else if (col.key === "buyPrice") patch.buyPrice = 0;
            else if (col.key === "buyDate") patch.buyDate = null;
            else if (col.key === "notes") patch.notes = "";
          }
          if (touched) patch.custom = custom;
          if (Object.keys(patch).length) cleared.push({ row, patch });
        }
        if (!cleared.length) return;
        setRows((prev) =>
          prev.map((rw) => {
            const u = cleared.find((x) => x.row.id === rw.id);
            if (!u) return rw;
            const n = { ...rw };
            const p = u.patch;
            if (p.symbol !== undefined) n.symbol = "";
            if (p.name !== undefined) n.name = "";
            if (p.quantity !== undefined) n.quantity = "0";
            if (p.buyPrice !== undefined) n.buyPrice = "0";
            if (p.buyDate !== undefined) n.buyDate = null;
            if (p.notes !== undefined) n.notes = "";
            if (p.custom) n.custom = p.custom as Record<string, string>;
            return n;
          })
        );
        cleared.forEach((u) =>
          fetch(`/api/holdings/${u.row.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(u.patch),
          }).catch(() => null)
        );
        setStatus(`Cleared ${cleared.length} row${cleared.length === 1 ? "" : "s"}`);
      } else if (e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        setAnchor(null);
        startEditing(r, c, e.key);
      }
    },
    [
      editing,
      visibleRows,
      sel,
      startEditing,
      COLS,
      range,
      copyRange,
    ]
  );

  /** Native paste handler — receives Excel's TSV payload. */
  const onGridPaste = useCallback(
    (e: React.ClipboardEvent) => {
      if (editing) return;
      const text = e.clipboardData.getData("text/plain");
      if (!text) return;
      e.preventDefault();
      void pasteFrom(text);
    },
    [editing, pasteFrom]
  );

  const onInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") { e.preventDefault(); commitEdit(e.shiftKey ? "up" : "down"); }
      else if (e.key === "Tab") { e.preventDefault(); commitEdit(e.shiftKey ? "left" : "right"); }
      else if (e.key === "Escape") {
        e.preventDefault();
        setEditing(null);
        gridRef.current?.focus({ preventScroll: true });
      }
    },
    [commitEdit]
  );

  useEffect(() => {
    if (editing) inputRef.current?.focus({ preventScroll: true });
  }, [editing?.r, editing?.c]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Totals ----- */

  const fxUsdInr = quotes[FX_SYMBOL]?.price ?? null;

  // Share the live FX rate with the workbook (used by the Sold sheet).
  useEffect(() => {
    onFxChange?.(fxUsdInr);
  }, [fxUsdInr, onFxChange]);

  const totals = useMemo(() => {
    // Per-market subtotals in each market's NATIVE currency (no FX applied),
    // so US and Indian numbers are never silently mixed.
    const mkSub = () => ({
      cost: 0,
      value: 0,
      dayChange: 0,
      hasValue: false,
      count: 0,
    });
    const sub: Record<BaseCcy, ReturnType<typeof mkSub>> = {
      USD: mkSub(),
      INR: mkSub(),
    };

    // Totals cover only the rows visible under the active market filter.
    for (const row of visibleRows) {
      if (!row.symbol.trim()) continue;
      const q = quotes[row.symbol.toUpperCase()];
      const c = computeRow(row, q);
      const ccy: BaseCcy = currencyOf(row, q) === "INR" ? "INR" : "USD";
      const s = sub[ccy];
      s.count++;
      s.cost += c.costBasis;
      if (c.marketValue !== null) {
        s.value += c.marketValue;
        s.hasValue = true;
        if (q?.change !== null && q?.change !== undefined) {
          s.dayChange += c.qty * q.change;
        }
      }
    }

    const finalize = (s: ReturnType<typeof mkSub>) => {
      const gain = s.hasValue ? s.value - s.cost : null;
      return {
        cost: s.cost,
        value: s.hasValue ? s.value : null,
        gain,
        gainPct: gain !== null && s.cost !== 0 ? (gain / s.cost) * 100 : null,
        dayChange: s.hasValue ? s.dayChange : null,
        count: s.count,
      };
    };

    const usd = finalize(sub.USD);
    const inr = finalize(sub.INR);

    // Combined grand total converted into the base currency at the live FX
    // rate. Only meaningful when the FX rate is loaded (or one side is empty).
    const conv = (v: number, from: BaseCcy): number | null => {
      if (from === baseCcy) return v;
      if (fxUsdInr === null || fxUsdInr === 0) return null;
      return from === "INR" ? v / fxUsdInr : v * fxUsdInr;
    };
    const addPair = (a: number | null, b: number | null): number | null =>
      a === null || b === null ? null : a + b;

    const cost = addPair(conv(usd.cost, "USD"), conv(inr.cost, "INR"));
    const value =
      usd.value === null && inr.value === null
        ? null
        : addPair(conv(usd.value ?? 0, "USD"), conv(inr.value ?? 0, "INR"));
    const dayChange =
      usd.dayChange === null && inr.dayChange === null
        ? null
        : addPair(conv(usd.dayChange ?? 0, "USD"), conv(inr.dayChange ?? 0, "INR"));
    const gain = value !== null && cost !== null ? value - cost : null;
    const gainPct =
      gain !== null && cost !== null && cost !== 0 ? (gain / cost) * 100 : null;

    return {
      usd,
      inr,
      // true when both markets have holdings → grand total is FX-converted
      mixed: usd.count > 0 && inr.count > 0,
      fxPending:
        usd.count > 0 && inr.count > 0 && (fxUsdInr === null || fxUsdInr === 0),
      cost: cost ?? 0,
      value,
      gain,
      gainPct,
      dayChange,
    };
  }, [visibleRows, quotes, baseCcy, fxUsdInr]);

  /* ----- Filter-bar derived values ----- */

  const accent = isIndia
    ? {
        active: "bg-[#b45309] text-white",
        pill: "bg-amber-100 text-amber-800",
        text: "text-[#b45309]",
        head: "bg-[#f0e0c0] text-[#6b4500]",
      }
    : {
        active: "bg-[#217346] text-white",
        pill: "bg-emerald-100 text-emerald-800",
        text: "text-[#217346]",
        head: "bg-[#cde5d8] text-[#0f5132]",
      };

  const filtersActive =
    dayFilter !== "all" || totalFilter !== "all" || sortBy !== null;

  // How many holdings belong to this market, before performance filtering.
  const marketCount = useMemo(
    () =>
      rows.filter((r) => {
        if (!r.symbol.trim()) return false;
        const q = quotes[r.symbol.toUpperCase()];
        return (currencyOf(r, q) === "INR" ? "INR" : "USD") === market;
      }).length,
    [rows, quotes, market]
  );

  const matchCount = visibleRows.filter((r) => r.symbol.trim()).length;

  // Up / down counts for today, across this market (ignores filters).
  const filterSummary = useMemo(() => {
    let up = 0;
    let down = 0;
    for (const r of rows) {
      if (!r.symbol.trim()) continue;
      const q = quotes[r.symbol.toUpperCase()];
      if ((currencyOf(r, q) === "INR" ? "INR" : "USD") !== market) continue;
      const pct = q?.changePercent;
      if (pct === null || pct === undefined) continue;
      if (pct > 0) up++;
      else if (pct < 0) down++;
    }
    return { up, down };
  }, [rows, quotes, market]);

  const selCol = COLS[sel.c];
  const selRow = visibleRows[sel.r];
  const selQuote = selRow ? quotes[selRow.symbol.toUpperCase()] : undefined;
  const formulaBarValue = selRow
    ? selCol.editable
      ? rawEditValue(selRow, selCol.key)
      : displayValue(selRow, selQuote, selCol.key)
    : "";

  const totalWidth = ROW_NUM_W + COLS.reduce((a, c) => a + c.width, 0);

  /* ----- Render ----- */

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f3f2f1] text-[13px]">
      {/* Title bar */}
      <header
        className={`relative overflow-hidden px-3 py-1 text-white shadow-md ${
          isIndia
            ? "bg-gradient-to-r from-[#7c3a00] via-[#9a5200] to-[#b45309]"
            : "bg-gradient-to-r from-[#12512f] via-[#1a6b41] to-[#217346]"
        }`}
      >
        {/* subtle decorative glow */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-emerald-300/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-48 w-48 rounded-full bg-emerald-200/5 blur-3xl" />

        <div className="relative flex items-center gap-1.5">
          {/* Brand */}
          <div className="flex min-w-0 shrink items-center gap-2">
            <div
              className={`hidden h-6 w-6 shrink-0 items-center justify-center rounded bg-white/95 text-[11px] font-black shadow-sm sm:flex ${
                isIndia ? "text-[#b45309]" : "text-[#217346]"
              }`}
            >
              X
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11.5px] font-bold leading-tight tracking-tight">
                {isIndia ? "India" : "US"}
                <span className="hidden lg:inline"> Portfolio</span>
                <span className="opacity-70">.xlsx</span>
              </div>
              <div className="flex items-center gap-1 truncate text-[9px] leading-tight text-white/75">
                <span className="relative flex h-1.5 w-1.5">
                  <span
                    className={`absolute inline-flex h-full w-full rounded-full ${
                      refreshing ? "animate-ping bg-amber-300" : "bg-emerald-400"
                    } opacity-75`}
                  />
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                      refreshing ? "bg-amber-300" : "bg-emerald-400"
                    }`}
                  />
                </span>
                <span className="truncate">
                  {refreshing
                    ? "Updating…"
                    : lastUpdated
                      ? `Live · ${lastUpdated.toLocaleTimeString()}`
                      : "Connecting…"}
                </span>
              </div>
            </div>
          </div>

          {/* Stat cards */}
          <div className="ml-auto flex min-w-0 flex-1 items-stretch gap-1">
            <StatCard
              label={`Market Value${totals.mixed ? ` · ${baseCcy}` : ""}`}
              value={
                totals.fxPending
                  ? "FX…"
                  : totals.value !== null
                    ? fmtMoney(totals.value, baseCcy)
                    : "—"
              }
              sub={
                totals.mixed && !totals.fxPending
                  ? `🇺🇸 ${totals.usd.value !== null ? fmtMoney(totals.usd.value, "USD") : "—"} + 🇮🇳 ${totals.inr.value !== null ? fmtMoney(totals.inr.value, "INR") : "—"}`
                  : `${visibleRows.filter((r) => r.symbol.trim()).length} position${
                      visibleRows.filter((r) => r.symbol.trim()).length === 1 ? "" : "s"
                    }`
              }
            />
            <StatCard
              label={`Total Gain / Loss${totals.mixed ? ` · ${baseCcy}` : ""}`}
              value={
                totals.fxPending
                  ? "FX…"
                  : totals.gain !== null
                    ? fmtMoney(totals.gain, baseCcy)
                    : "—"
              }
              tone={totals.gain === null ? "neutral" : totals.gain >= 0 ? "up" : "down"}
              badge={totals.gain !== null && !totals.fxPending ? fmtPct(totals.gainPct) : undefined}
              sub={
                totals.mixed && !totals.fxPending
                  ? `🇺🇸 ${totals.usd.gain !== null ? fmtMoney(totals.usd.gain, "USD") : "—"} · 🇮🇳 ${totals.inr.gain !== null ? fmtMoney(totals.inr.gain, "INR") : "—"}`
                  : undefined
              }
            />
            <StatCard
              label={`Day Change${totals.mixed ? ` · ${baseCcy}` : ""}`}
              value={
                totals.fxPending
                  ? "FX…"
                  : totals.dayChange !== null
                    ? fmtMoney(totals.dayChange, baseCcy)
                    : "—"
              }
              tone={
                totals.dayChange === null ? "neutral" : totals.dayChange >= 0 ? "up" : "down"
              }
              sub={
                totals.mixed && !totals.fxPending
                  ? `🇺🇸 ${totals.usd.dayChange !== null ? fmtMoney(totals.usd.dayChange, "USD") : "—"} · 🇮🇳 ${totals.inr.dayChange !== null ? fmtMoney(totals.inr.dayChange, "INR") : "—"}`
                  : undefined
              }
            />

            {/* Market identity + FX reference */}
            <div className="hidden shrink-0 flex-col items-end justify-center rounded border border-white/15 bg-white/10 px-1.5 py-0.5 leading-tight backdrop-blur-sm md:flex">
              <div
                className={`whitespace-nowrap rounded bg-white px-1 text-[9px] font-bold ${
                  isIndia ? "text-[#b45309]" : "text-[#166534]"
                }`}
              >
                {isIndia ? "🇮🇳 NSE/BSE" : "🇺🇸 US"}
              </div>
              <div className="whitespace-nowrap text-[8px] tabular-nums text-white/70">
                {fxUsdInr !== null ? `₹${fxUsdInr.toFixed(2)}/$` : "FX…"}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Ribbon / toolbar */}
      <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-[#d1d1d1] bg-white px-2 py-0.5 text-[11px]">
        <button
          onClick={addRow}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-[#e6f2ec] hover:border-[#217346]"
        >
          ＋ Add
        </button>
        <button
          onClick={sellRow}
          disabled={!selRow || !selRow.symbol.trim()}
          className="shrink-0 rounded border border-[#c8a800] bg-[#fff9e6] px-2 py-0.5 font-semibold text-[#8a5a00] hover:border-[#8a5a00] hover:bg-[#fdf0cc] disabled:opacity-40"
          title="Sell this holding (full or partial) and log it on the Sold tab"
        >
          💰 Sell
        </button>
        <button
          onClick={deleteRow}
          disabled={!selRow}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-red-50 hover:border-red-400 disabled:opacity-40"
        >
          ✕ Delete
        </button>
        <div className="mx-1 h-5 w-px bg-[#d1d1d1]" />
        <button
          onClick={() => refreshQuotes()}
          disabled={refreshing}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-[#e6f2ec] hover:border-[#217346] disabled:opacity-50"
        >
          {refreshing ? "⟳ Refreshing…" : "⟳ Refresh"}
        </button>
        <button
          onClick={() => onExport?.("xlsx")}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Download both sheets (Holdings + Sold) as one Excel workbook"
        >
          ⬇ Excel
        </button>
        <button
          onClick={() => onExport?.("csv")}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Download both sheets as one combined CSV"
        >
          ⬇ CSV
        </button>
        <button
          onClick={() => void copyRange()}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Copy the selected cells (Ctrl+C) — paste into Excel"
        >
          ⧉ Copy
        </button>
        <button
          onClick={async () => {
            try {
              const t = await navigator.clipboard.readText();
              if (t) void pasteFrom(t);
              else setStatus("Clipboard is empty");
            } catch {
              setStatus("Press Ctrl+V to paste from Excel");
            }
          }}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Paste rows copied from Excel (Ctrl+V)"
        >
          📋 Paste
        </button>
        <button
          onClick={() => setColsOpen(true)}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Show/hide, rename, reorder and add your own columns for this portfolio"
        >
          ⚙ Columns
        </button>
        <button
          onClick={onImport}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title="Import holdings and sold shares from an Excel or CSV file"
        >
          ⬆ Import
        </button>
        <div className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
            auto-refresh 60s
          </span>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-[#d1d1d1] bg-[#fafafa] px-2 py-0.5 text-[10.5px]">

        <FilterGroup
          label="Day"
          value={dayFilter}
          onChange={setDayFilter}
          accent={accent}
        />
        <FilterGroup
          label="Overall"
          value={totalFilter}
          onChange={setTotalFilter}
          accent={accent}
        />

        <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-300" />

        {sortBy ? (
          <button
            onClick={() => setSortBy(null)}
            title="Clear sorting"
            className="flex shrink-0 items-center gap-1 rounded border border-slate-400 bg-white px-1.5 py-0.5 font-semibold text-slate-700 hover:bg-slate-100"
          >
            Sorted by{" "}
            <span className={accent.text}>
              {COLS.find((c) => c.key === sortBy.key)?.label ?? sortBy.key}
            </span>
            {sortBy.dir === "asc" ? "↑" : "↓"}
            <span className="text-slate-400">✕</span>
          </button>
        ) : (
          <span className="shrink-0 text-slate-400">Click any column header to sort</span>
        )}

        {/* Quick presets */}
        <div className="mx-0.5 hidden h-4 w-px shrink-0 bg-slate-300 lg:block" />
        <button
          onClick={() => {
            setDayFilter("gain");
            setTotalFilter("all");
            setSortBy({ key: "dayChangePct", dir: "desc" });
          }}
          className="hidden shrink-0 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-100 lg:block"
          title="Today's gainers, best first"
        >
          ▲ Winners
        </button>
        <button
          onClick={() => {
            setDayFilter("loss");
            setTotalFilter("all");
            setSortBy({ key: "dayChangePct", dir: "asc" });
          }}
          className="hidden shrink-0 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-700 hover:bg-rose-100 lg:block"
          title="Today's losers, worst first"
        >
          ▼ Losers
        </button>
        <button
          onClick={() => {
            setDayFilter("all");
            setTotalFilter("loss");
            setSortBy({ key: "gain", dir: "asc" });
          }}
          className="hidden shrink-0 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-700 hover:bg-amber-100 lg:block"
          title="Positions currently underwater, worst first"
        >
          ⚠ Underwater
        </button>

        {filtersActive && (
          <button
            onClick={() => {
              setDayFilter("all");
              setTotalFilter("all");
              setSortBy(null);
            }}
            className="shrink-0 rounded border border-slate-400 bg-white px-1.5 py-0.5 font-semibold text-slate-600 hover:bg-slate-100"
            title="Clear all filters"
          >
            ✕ Clear
          </button>
        )}

        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2 text-slate-500">
          {filtersActive && (
            <span className={`rounded-full px-1.5 py-0.5 font-semibold ${accent.pill}`}>
              {matchCount}/{marketCount}
            </span>
          )}
          <span className="tabular-nums">
            <span className="text-emerald-700">{filterSummary.up} ▲</span>
            {" · "}
            <span className="text-rose-600">{filterSummary.down} ▼</span>
          </span>
        </span>
      </div>

      {/* Formula bar */}
      <div className="flex items-center border-b border-[#d1d1d1] bg-white">
        <div className="flex h-6 w-14 shrink-0 items-center justify-center border-r border-[#d1d1d1] text-[11px] font-semibold text-slate-600">
          {selRow ? `${selCol.letter}${sel.r + 1}` : "—"}
        </div>
        <div className="flex h-6 w-7 shrink-0 items-center justify-center border-r border-[#d1d1d1] text-[11px] italic text-slate-400">
          fx
        </div>
        <div className="flex-1 truncate px-2 text-[11px] text-slate-700">
          {!selCol.editable && selRow ? (
            <span className="text-slate-400">
              {formulaHint(selCol.key, COLS, sel.r + 1)}
            </span>
          ) : null}
          {editing ? editing.value : formulaBarValue}
        </div>
      </div>

      {/* Grid */}
      <div
        className="flex-1 overflow-auto bg-white"
        onMouseDown={(e) => {
          // Only grab keyboard focus when the click is inside the holdings
          // grid — clicks in the sold section below must keep their own focus.
          if (gridRef.current?.contains(e.target as Node)) {
            gridRef.current.focus({ preventScroll: true });
          }
        }}
      >
        <div
          ref={gridRef}
          tabIndex={0}
          onKeyDown={onGridKeyDown}
          onPaste={onGridPaste}
          onMouseUp={() => setDragSel(false)}
          className="outline-none"
          style={{ width: totalWidth }}
        >
          {/* Column headers */}
          <div className="sticky top-0 z-20 flex border-b border-[#c6c6c6] bg-[#e6e6e6]">
            <div
              className="sticky left-0 z-30 border-r border-[#c6c6c6] bg-[#e6e6e6]"
              style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W }}
            />
            {COLS.map((col, ci) => {
              const sorted = sortBy?.key === col.key;
              const isDragging = dragCol === col.key;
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
                    e.dataTransfer.dropEffect = "move";
                    if (dropCol !== col.key) setDropCol(col.key);
                  }}
                  onDragLeave={() => setDropCol((d) => (d === col.key ? null : d))}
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
                  className={`group relative flex select-none flex-col items-center justify-center border-r py-0.5 ${
                    ci > 0 ? "cursor-pointer" : "cursor-pointer"
                  } ${
                    ci === 0
                      ? "sticky z-30 border-r-2 border-[#a8b8ae]"
                      : "border-[#c6c6c6]"
                  } ${
                    sorted
                      ? accent.head
                      : sel.c === ci
                        ? accent.head
                        : ci === 0
                          ? "bg-[#e6e6e6] text-slate-600"
                          : "text-slate-600 hover:bg-[#dcdcdc]"
                  } ${isDragging ? "opacity-40" : ""} ${
                    isTarget ? "ring-2 ring-inset ring-blue-500" : ""
                  }`}
                  style={{
                    width: col.width,
                    minWidth: col.width,
                    ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                  }}
                >
                  <div className="flex items-center gap-0.5 text-[10px] font-semibold leading-none">
                    {ci > 0 && (
                      <span className="text-[8px] text-slate-400" title="Drag to reorder">
                        ⠿
                      </span>
                    )}
                    {col.letter}
                  </div>
                  <div className="flex items-center gap-0.5 text-[11px] font-semibold leading-tight">
                    <span className="truncate">{col.label}</span>
                    {!col.editable && (
                      <span className="text-[9px] text-slate-400">ƒ</span>
                    )}
                    <span
                      className={`text-[9px] ${
                        sorted ? "" : "text-slate-300 opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      {sorted ? (sortBy?.dir === "asc" ? "▲" : "▼") : "⇅"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Data rows */}
          {loading ? (
            <div className="p-6 text-slate-500">Loading portfolio…</div>
          ) : visibleRows.length === 0 && rows.length > 0 ? (
            <div className="p-6 text-slate-500">
              {filtersActive ? (
                <>
                  No holdings match the current filter.{" "}
                  <button
                    onClick={() => {
                      setDayFilter("all");
                      setTotalFilter("all");
                      setSortBy(null);
                    }}
                    className="font-semibold text-slate-700 underline hover:no-underline"
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <>
                  No {isIndia ? "Indian (NSE/BSE)" : "US-market"} holdings yet — add
                  one below{isIndia ? " (e.g. RELIANCE.NS)" : " (e.g. AAPL)"}.
                </>
              )}
            </div>
          ) : (
            visibleRows.map((row, ri) => {
              const q = quotes[row.symbol.toUpperCase()];
              const comp = computeRow(row, q);
              const exch = exchangeOf(row.symbol, q);
              const longTerm = isLongTerm(row.buyDate);
              const held = daysHeld(row.buyDate);
              return (
                <div
                  key={row.id}
                  title={
                    longTerm && held !== null
                      ? `Long-term holding — held ${held} days (> 1 year)`
                      : undefined
                  }
                  className={`flex border-b ${
                    longTerm ? "border-[#c8e6d3]" : "border-[#e2e2e2]"
                  } ${
                    sel.r === ri
                      ? longTerm
                        ? "bg-[#dcf0e4]"
                        : "bg-[#f2f8f5]"
                      : longTerm
                        ? "bg-[#e7f6ed]"
                        : ri % 2 === 1
                          ? "bg-[#fbfbfb]"
                          : "bg-white"
                  }`}
                >
                  <div
                    className={`sticky left-0 z-10 flex items-center justify-center border-r border-[#c6c6c6] text-[11px] font-semibold ${
                      sel.r === ri
                        ? "bg-[#cde5d8] text-[#0f5132]"
                        : longTerm
                          ? "bg-[#d4ecdd] text-[#0f5132]"
                          : "bg-[#e6e6e6] text-slate-500"
                    }`}
                    style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W }}
                  >
                    {ri + 1}
                  </div>
                  {COLS.map((col, ci) => {
                    const isSel = sel.r === ri && sel.c === ci;
                    const isEditing = editing && editing.r === ri && editing.c === ci;
                    let text = displayValue(row, q, col.key);
                    let colorCls = "text-slate-800";
                    if (col.key === "gain" || col.key === "gainPct") {
                      if (comp.gain !== null)
                        colorCls = comp.gain >= 0 ? "text-emerald-700" : "text-red-600";
                    } else if (col.key === "dayChangePct") {
                      if (comp.dayChangePct !== null)
                        colorCls = comp.dayChangePct >= 0 ? "text-emerald-700" : "text-red-600";
                    } else if (col.key === "livePrice") {
                      colorCls = q?.error ? "text-slate-400" : "text-slate-900 font-medium";
                      if (row.symbol && !q && !refreshing) text = "…";
                    } else if (col.key === "symbol") {
                      colorCls = "font-semibold text-[#1a5c3a]";
                    } else if (!col.editable) {
                      colorCls = "text-slate-700";
                    }
                    // Frozen (sticky) symbol column needs its own opaque
                    // background matching the row state, since the row's
                    // background scrolls away underneath it.
                    const frozen = ci === 0;
                    const frozenBg =
                      sel.r === ri
                        ? longTerm
                          ? "bg-[#dcf0e4]"
                          : "bg-[#f2f8f5]"
                        : longTerm
                          ? "bg-[#e7f6ed]"
                          : ri % 2 === 1
                            ? "bg-[#fbfbfb]"
                            : "bg-white";
                    return (
                      <div
                        key={col.key}
                        onMouseDown={(e) => {
                          if (isEditing) return;
                          if (editing) commitEdit("stay");
                          if (e.shiftKey) {
                            // Extend the range from the existing anchor.
                            setAnchor((a) => a ?? { r: sel.r, c: sel.c });
                            setSel({ r: ri, c: ci });
                          } else {
                            setAnchor(null);
                            setSel({ r: ri, c: ci });
                            setDragSel(true);
                          }
                        }}
                        onMouseEnter={() => {
                          if (!dragSel || isEditing) return;
                          setAnchor((a) => a ?? { r: sel.r, c: sel.c });
                          setSel({ r: ri, c: ci });
                        }}
                        onDoubleClick={() => startEditing(ri, ci)}
                        title={col.key === "livePrice" ? quoteTooltip(q) : undefined}
                        className={`flex items-center px-1.5 tabular-nums ${
                          frozen
                            ? `sticky z-10 border-r-2 border-[#a8b8ae] ${frozenBg}`
                            : `relative border-r ${
                                longTerm ? "border-[#c8e6d3]" : "border-[#e2e2e2]"
                              }`
                        } ${
                          col.align === "right" ? "justify-end" : "justify-start"
                        } ${colorCls} ${
                          !frozen && !col.editable
                            ? longTerm
                              ? "bg-[#ddf1e5]"
                              : "bg-[#f7f9f8]"
                            : ""
                        } ${
                          !isSel && inRange(ri, ci)
                            ? isIndia
                              ? "bg-amber-100/70"
                              : "bg-emerald-100/70"
                            : ""
                        } ${
                          isSel
                            ? `${frozen ? "z-20" : "z-[5]"} outline outline-2 -outline-offset-1 ${
                                isIndia ? "outline-[#b45309]" : "outline-[#217346]"
                              }`
                            : ""
                        }`}
                        style={{
                          width: col.width,
                          minWidth: col.width,
                          height: 26,
                          cursor: "cell",
                          ...(frozen ? { left: ROW_NUM_W } : {}),
                        }}
                      >
                        {isEditing ? (
                          <input
                            ref={inputRef}
                            value={editing.value}
                            onChange={(e) =>
                              setEditing((ed) => (ed ? { ...ed, value: e.target.value } : ed))
                            }
                            onKeyDown={onInputKeyDown}
                            onBlur={() => commitEdit("stay")}
                            placeholder={col.key === "buyDate" ? "YYYY-MM-DD" : ""}
                            className={`absolute inset-0 h-full w-full border-2 border-[#217346] bg-white px-1 outline-none ${
                              col.align === "right" ? "text-right" : "text-left"
                            }`}
                          />
                        ) : (
                          <>
                            <span className="truncate">{text}</span>
                            {col.key === "symbol" && exch && (
                              <span className="ml-1 shrink-0 rounded bg-orange-100 px-1 text-[9px] font-bold leading-4 text-orange-700">
                                {exch}
                              </span>
                            )}
                            {col.key === "held" && held !== null && (
                              <span
                                className={`ml-1 shrink-0 rounded px-1 text-[9px] font-bold leading-4 ${
                                  longTerm
                                    ? "bg-[#217346] text-white"
                                    : "bg-slate-200 text-slate-600"
                                }`}
                                title={
                                  longTerm
                                    ? `Long-term: held ${held} days (> 1 year)`
                                    : `Short-term: held ${held} days`
                                }
                              >
                                {longTerm ? "LT" : "ST"}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}

          {/* Add-row strip */}
          {!loading && (
            <div
              className="flex cursor-pointer items-center border-b border-[#e2e2e2] text-slate-400 hover:bg-[#e6f2ec] hover:text-[#217346]"
              onClick={addRow}
            >
              <div
                className="sticky left-0 flex items-center justify-center border-r border-[#c6c6c6] bg-[#e6e6e6] text-[13px]"
                style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W, height: 26 }}
              >
                ＋
              </div>
              <div className="px-2 italic">Click to add a holding…</div>
            </div>
          )}

          {/* Totals rows: native per-market subtotals + converted grand total */}
          {!loading && visibleRows.length > 0 && (
            <div className="z-10 border-t-2 border-[#217346]">
              {(
                [
                  // Per-market subtotals in NATIVE currency (only when mixed).
                  ...(totals.mixed
                    ? ([
                        {
                          rowKey: "us",
                          gutter: "Σ$",
                          label: "SUB US",
                          desc: `🇺🇸 ${totals.usd.count} US holding${totals.usd.count === 1 ? "" : "s"}, in USD`,
                          t: totals.usd,
                          ccy: "USD" as const,
                          strong: false,
                        },
                        {
                          rowKey: "in",
                          gutter: "Σ₹",
                          label: "SUB IN",
                          desc: `🇮🇳 ${totals.inr.count} Indian holding${totals.inr.count === 1 ? "" : "s"}, in INR`,
                          t: totals.inr,
                          ccy: "INR" as const,
                          strong: false,
                        },
                      ] as const)
                    : []),
                  {
                    rowKey: "grand",
                    gutter: "Σ",
                    label: "TOTAL",
                    desc: totals.mixed
                      ? totals.fxPending
                        ? "combined — waiting for USD/INR rate…"
                        : `combined in ${baseCcy} @ ₹${fxUsdInr?.toFixed(2)}/USD`
                      : `${isIndia ? "🇮🇳 Indian market, in INR" : "🇺🇸 US market, in USD"}${
                          filtersActive ? " — filtered subset" : ""
                        }`,
                    t: totals.mixed
                      ? {
                          cost: totals.cost,
                          value: totals.value,
                          gain: totals.gain,
                          gainPct: totals.gainPct,
                        }
                      : totals.inr.count > 0 && totals.usd.count === 0
                        ? totals.inr
                        : totals.usd,
                    ccy:
                      totals.mixed
                        ? baseCcy
                        : totals.inr.count > 0 && totals.usd.count === 0
                          ? ("INR" as const)
                          : ("USD" as const),
                    strong: true,
                  },
                ] as Array<{
                  rowKey: string;
                  gutter: string;
                  label: string;
                  desc: string;
                  t: { cost: number; value: number | null; gain: number | null; gainPct: number | null };
                  ccy: string;
                  strong: boolean;
                }>
              ).map((tr) => (
                <div
                  key={tr.rowKey}
                  className={`flex font-semibold ${
                    tr.strong
                      ? "border-t border-[#9fceb4] bg-[#d9ede2]"
                      : "bg-[#eef7f2]"
                  }`}
                >
                  <div
                    className="sticky left-0 z-30 flex items-center justify-center border-r border-[#c6c6c6] bg-[#cde5d8] text-[10px] text-[#0f5132]"
                    style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W, height: 26 }}
                  >
                    {tr.gutter}
                  </div>
                  {COLS.map((col, ci) => {
                    const hideMoney = tr.rowKey === "grand" && totals.fxPending;
                    let text = "";
                    let cls = "text-[#0f5132]";
                    if (col.key === "symbol") text = tr.label;
                    else if (col.key === "name") {
                      text = tr.desc;
                      cls = "text-[#0f5132] font-normal text-[11px]";
                    } else if (col.key === "costBasis")
                      text = hideMoney ? "…" : fmtMoney(tr.t.cost, tr.ccy);
                    else if (col.key === "marketValue")
                      text = hideMoney
                        ? "…"
                        : tr.t.value !== null
                          ? fmtMoney(tr.t.value, tr.ccy)
                          : "";
                    else if (col.key === "gain") {
                      text = hideMoney
                        ? "…"
                        : tr.t.gain !== null
                          ? fmtMoney(tr.t.gain, tr.ccy)
                          : "";
                      cls =
                        tr.t.gain !== null && tr.t.gain < 0
                          ? "text-red-600"
                          : "text-emerald-700";
                    } else if (col.key === "gainPct") {
                      text = hideMoney ? "…" : fmtPct(tr.t.gainPct);
                      cls =
                        tr.t.gainPct !== null && tr.t.gainPct < 0
                          ? "text-red-600"
                          : "text-emerald-700";
                    }
                    return (
                      <div
                        key={col.key}
                        className={`flex items-center px-1.5 tabular-nums ${
                          ci === 0
                            ? `sticky z-30 border-r-2 border-[#a8b8ae] ${
                                tr.strong ? "bg-[#d9ede2]" : "bg-[#eef7f2]"
                              }`
                            : "border-r border-[#cde5d8]"
                        } ${
                          col.align === "right" ? "justify-end" : "justify-start"
                        } ${cls}`}
                        style={{
                          width: col.width,
                          minWidth: col.width,
                          height: 26,
                          ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                        }}
                      >
                        <span className="truncate">{text}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sold shares for this market, directly below the holdings table */}
        {renderSoldSection?.(restoreSale, lookupHolding)}
      </div>

      <SellDialog
        request={sellReq}
        onCancel={() => setSellReq(null)}
        onConfirm={confirmSell}
      />

      <ColumnSettings
        open={colsOpen}
        market={market}
        config={config}
        onClose={() => setColsOpen(false)}
        onSave={saveConfig}
      />

      {/* Status bar */}
      <div
        className={`flex items-center gap-2 overflow-x-auto whitespace-nowrap border-t border-[#d1d1d1] px-2 py-0.5 text-[10.5px] text-white lg:gap-3 ${
          isIndia ? "bg-[#b45309]" : "bg-[#217346]"
        }`}
      >
        <span className="truncate">{status}</span>
        <span className="hidden items-center gap-1 xl:flex">
          <span className="inline-block h-3 w-3 rounded-sm border border-white/40 bg-[#e7f6ed]" />
          Long-term (held &gt; 1 yr)
        </span>
        <span className="ml-auto shrink-0">
          {rangeCount > 1 && (
            <span className="mr-2 rounded bg-white/20 px-1.5 font-semibold">
              {range.r2 - range.r1 + 1}R × {range.c2 - range.c1 + 1}C selected
            </span>
          )}
          {clipNote && (
            <span className="mr-2 rounded bg-white px-1.5 font-semibold text-[#217346]">
              {clipNote}
            </span>
          )}
          {filtersActive
            ? `${matchCount}/${marketCount} holdings (filtered)`
            : `${matchCount} holding${matchCount === 1 ? "" : "s"}`}
          {soldCount > 0 && ` · ${soldCount} sold`}
        </span>
        <span className="hidden xl:inline">
          {isIndia
            ? "Type RELIANCE or RELIANCE.NS · .BO for BSE · Enter ↵ next row"
            : "Type a US ticker e.g. AAPL · Enter ↵ next row · Tab → next column"}
        </span>
        {tabBar}
      </div>
    </div>
  );
}
