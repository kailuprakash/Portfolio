"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useWorkbookNavigation } from "@/components/WorkbookNavigation";
import ExportWorkbookButton from "@/components/ExportWorkbookButton";
import ImportWorkbookButton, {
  WORKBOOK_IMPORTED_EVENT,
} from "@/components/ImportWorkbookButton";
import PortfolioSoldSection from "@/components/PortfolioSoldSection";
import { PORTFOLIO_DATA_CHANGED_EVENT } from "@/lib/portfolio-events";

/* ---------- Types ---------- */

type HoldingRow = {
  id: number;
  symbol: string;
  market: string;
  name: string;
  quantity: string;
  buyPrice: string;
  buyDate: string | null;
  notes: string;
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

type BaseCcy = "USD" | "INR";
type DayPerformanceFilter = "ANY" | "GAIN" | "LOSS" | "FLAT";
type OverallPerformanceFilter = "ANY" | "GAIN" | "LOSS" | "FLAT";
type PerformanceFilters = {
  day: DayPerformanceFilter;
  overall: OverallPerformanceFilter;
};

const DEFAULT_PERFORMANCE_FILTERS: PerformanceFilters = {
  day: "ANY",
  overall: "ANY",
};

type ColKey =
  | "symbol"
  | "name"
  | "quantity"
  | "buyPrice"
  | "buyDate"
  | "holdingDays"
  | "costBasis"
  | "livePrice"
  | "dayChangePct"
  | "marketValue"
  | "gain"
  | "gainPct"
  | "notes";

type ColDef = {
  key: ColKey;
  letter: string;
  label: string;
  width: number;
  editable: boolean;
  align: "left" | "right";
  numeric?: boolean;
};

type FieldSettings = {
  hiddenColumns: ColKey[];
  columnLabels: Partial<Record<ColKey, string>>;
};

type FieldSettingsByMarket = Record<"US" | "INDIA", FieldSettings>;

const DEFAULT_FIELD_SETTINGS: FieldSettings = {
  hiddenColumns: [],
  columnLabels: {},
};

const COLS: ColDef[] = [
  { key: "symbol", letter: "A", label: "Symbol", width: 96, editable: true, align: "left" },
  { key: "name", letter: "B", label: "Company / Asset", width: 190, editable: true, align: "left" },
  { key: "quantity", letter: "C", label: "Qty", width: 90, editable: true, align: "right", numeric: true },
  { key: "buyPrice", letter: "D", label: "Buy Price", width: 100, editable: true, align: "right", numeric: true },
  { key: "buyDate", letter: "E", label: "Buy Date", width: 110, editable: true, align: "left" },
  { key: "holdingDays", letter: "F", label: "Holding Days", width: 118, editable: false, align: "right", numeric: true },
  { key: "costBasis", letter: "G", label: "Cost Basis", width: 110, editable: false, align: "right", numeric: true },
  { key: "livePrice", letter: "H", label: "Live Price", width: 100, editable: false, align: "right", numeric: true },
  { key: "dayChangePct", letter: "I", label: "Day %", width: 84, editable: false, align: "right", numeric: true },
  { key: "marketValue", letter: "J", label: "Mkt Value", width: 115, editable: false, align: "right", numeric: true },
  { key: "gain", letter: "K", label: "Gain / Loss", width: 115, editable: false, align: "right", numeric: true },
  { key: "gainPct", letter: "L", label: "G/L %", width: 84, editable: false, align: "right", numeric: true },
  { key: "notes", letter: "M", label: "Notes", width: 200, editable: true, align: "left" },
];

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

/** Stable market assignment; suffix fallback supports pre-migration rows. */
function holdingMarket(row: HoldingRow): "US" | "INDIA" {
  if (row.market === "INDIA") return "INDIA";
  const symbol = row.symbol.toUpperCase();
  return symbol.endsWith(".NS") || symbol.endsWith(".BO") ? "INDIA" : "US";
}

/** India-tab bare symbols explicitly query NSE; .BO keeps BSE selection. */
function quoteSymbolFor(row: HoldingRow): string {
  const symbol = row.symbol.trim().toUpperCase();
  if (
    holdingMarket(row) === "INDIA" &&
    symbol &&
    !symbol.includes(".") &&
    !symbol.includes("=") &&
    !symbol.includes("-")
  ) {
    return `${symbol}.NS`;
  }
  return symbol;
}

/** Currency is fixed by the independent portfolio tab. */
function currencyOf(row: HoldingRow, _quote: Quote | undefined): string {
  return holdingMarket(row) === "INDIA" ? "INR" : "USD";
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
  return Math.max(
    0,
    Math.floor((Date.now() - d.getTime()) / (24 * 60 * 60 * 1000))
  );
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
    case "holdingDays": {
      const held = daysHeld(row.buyDate);
      return held === null ? "" : `${held.toLocaleString("en-US")} days`;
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
  }
}

function rawEditValue(row: HoldingRow, key: ColKey): string {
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

/* ---------- Main component ---------- */

type SaleDraft = {
  quantity: string;
  sellPrice: string;
  sellDate: string;
  notes: string;
};

export default function PortfolioSheet() {
  const { currentSheet, openSheet } = useWorkbookNavigation();
  const portfolioMarket: "US" | "INDIA" =
    currentSheet === "india" ? "INDIA" : "US";
  const baseCcy: BaseCcy = portfolioMarket === "INDIA" ? "INR" : "USD";
  const [rows, setRows] = useState<HoldingRow[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [editing, setEditing] = useState<{ r: number; c: number; value: string } | null>(null);
  const [status, setStatus] = useState<string>("Ready");
  const [performanceFilters, setPerformanceFilters] = useState<
    Record<"US" | "INDIA", PerformanceFilters>
  >({
    US: { ...DEFAULT_PERFORMANCE_FILTERS },
    INDIA: { ...DEFAULT_PERFORMANCE_FILTERS },
  });
  const activeFilters = performanceFilters[portfolioMarket];
  const [fieldSettings, setFieldSettings] = useState<FieldSettingsByMarket>({
    US: { ...DEFAULT_FIELD_SETTINGS },
    INDIA: { ...DEFAULT_FIELD_SETTINGS },
  });
  const [fieldDraft, setFieldDraft] = useState<FieldSettings | null>(null);
  const [savingFields, setSavingFields] = useState(false);
  const activeFieldSettings = fieldSettings[portfolioMarket];
  const activeCols = useMemo(
    () =>
      COLS.filter(
        (column) =>
          column.key === "symbol" ||
          !activeFieldSettings.hiddenColumns.includes(column.key)
      ).map((column) => ({
        ...column,
        label: activeFieldSettings.columnLabels[column.key] || column.label,
      })),
    [activeFieldSettings]
  );
  const [saleDraft, setSaleDraft] = useState<SaleDraft | null>(null);
  const [recordingSale, setRecordingSale] = useState(false);
  const [saleError, setSaleError] = useState("");

  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HoldingRow[]>(rows);
  rowsRef.current = rows;

  // US and India are independent portfolio sheets backed by a persisted
  // market field. Performance filters are applied only inside that sheet.
  const marketRows = useMemo(
    () => rows.filter((row) => holdingMarket(row) === portfolioMarket),
    [rows, portfolioMarket]
  );

  const visibleRows = useMemo(
    () =>
      marketRows.filter((row) => {
        // Keep a new blank row visible while the user is entering its ticker.
        if (!row.symbol.trim()) return true;
        const quote = quotes[quoteSymbolFor(row)];
        const computed = computeRow(row, quote);
        const day = computed.dayChangePct;
        const overall = computed.gain;

        const matchesDay =
          activeFilters.day === "ANY" ||
          (activeFilters.day === "GAIN" && day !== null && day > 0) ||
          (activeFilters.day === "LOSS" && day !== null && day < 0) ||
          (activeFilters.day === "FLAT" && day !== null && day === 0);
        const matchesOverall =
          activeFilters.overall === "ANY" ||
          (activeFilters.overall === "GAIN" && overall !== null && overall > 0) ||
          (activeFilters.overall === "LOSS" && overall !== null && overall < 0) ||
          (activeFilters.overall === "FLAT" && overall !== null && overall === 0);
        return matchesDay && matchesOverall;
      }),
    [marketRows, quotes, activeFilters]
  );

  const visibleRef = useRef<HoldingRow[]>(visibleRows);
  visibleRef.current = visibleRows;
  const activeColsRef = useRef<ColDef[]>(activeCols);
  activeColsRef.current = activeCols;

  useEffect(() => {
    setEditing(null);
    setFieldDraft(null);
    setSel((selection) => ({
      r: Math.max(
        0,
        Math.min(selection.r, Math.max(0, visibleRows.length - 1))
      ),
      c: Math.max(0, Math.min(selection.c, activeCols.length - 1)),
    }));
  }, [portfolioMarket, visibleRows.length, activeCols.length]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          `/api/portfolio-settings/${portfolioMarket}`,
          { cache: "no-store" }
        );
        if (!response.ok) return;
        const data = await response.json();
        if (cancelled) return;
        const validKeys = new Set(COLS.map((column) => column.key));
        const hiddenColumns = Array.isArray(data.hiddenColumns)
          ? data.hiddenColumns.filter(
              (key: unknown): key is ColKey =>
                typeof key === "string" &&
                key !== "symbol" &&
                validKeys.has(key as ColKey)
            )
          : [];
        const columnLabels: Partial<Record<ColKey, string>> = {};
        if (data.columnLabels && typeof data.columnLabels === "object") {
          for (const [key, label] of Object.entries(data.columnLabels)) {
            if (
              validKeys.has(key as ColKey) &&
              typeof label === "string" &&
              label.trim()
            ) {
              columnLabels[key as ColKey] = label.trim();
            }
          }
        }
        setFieldSettings((current) => ({
          ...current,
          [portfolioMarket]: { hiddenColumns, columnLabels },
        }));
      } catch {
        // Keep the default field layout if settings cannot be loaded.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [portfolioMarket]);

  /* ----- Data loading ----- */

  const refreshQuotes = useCallback(async (symbolList?: string[]) => {
    const symbols =
      symbolList ??
      Array.from(
        new Set(
          rowsRef.current
            .filter((row) => holdingMarket(row) === portfolioMarket)
            .map(quoteSymbolFor)
            .filter(Boolean)
        )
      );
    if (symbols.length === 0) {
      setLastUpdated(new Date());
      return;
    }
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
  }, [portfolioMarket]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/holdings");
        const data: HoldingRow[] = res.ok ? await res.json() : [];
        if (cancelled) return;
        setRows(data);
        setLoading(false);
        const symbols = Array.from(
          new Set(
            data
              .filter((row) => holdingMarket(row) === portfolioMarket)
              .map(quoteSymbolFor)
              .filter(Boolean)
          )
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
  }, [refreshQuotes]);

  useEffect(() => {
    const reloadPortfolio = async () => {
      try {
        const response = await fetch("/api/holdings", { cache: "no-store" });
        if (!response.ok) throw new Error("Failed");
        const data: HoldingRow[] = await response.json();
        setRows(data);
        const symbols = Array.from(
          new Set(
            data
              .filter((row) => holdingMarket(row) === portfolioMarket)
              .map(quoteSymbolFor)
              .filter(Boolean)
          )
        );
        if (symbols.length) await refreshQuotes(symbols);
        setStatus(
          `${portfolioMarket === "INDIA" ? "India" : "US"} Portfolio refreshed`
        );
      } catch {
        setStatus("Refresh the page to reload the Portfolio");
      }
    };
    window.addEventListener(WORKBOOK_IMPORTED_EVENT, reloadPortfolio);
    window.addEventListener(PORTFOLIO_DATA_CHANGED_EVENT, reloadPortfolio);
    return () => {
      window.removeEventListener(WORKBOOK_IMPORTED_EVENT, reloadPortfolio);
      window.removeEventListener(PORTFOLIO_DATA_CHANGED_EVENT, reloadPortfolio);
    };
  }, [portfolioMarket, refreshQuotes]);

  // Auto-refresh prices every 60 seconds.
  useEffect(() => {
    const t = setInterval(() => refreshQuotes(), 60_000);
    return () => clearInterval(t);
  }, [refreshQuotes]);

  /* ----- Mutations ----- */

  const persistCell = useCallback(
    async (rowId: number, key: ColKey, value: string) => {
      const payload: Record<string, string | number | null> = {};
      if (key === "symbol") payload.symbol = value.trim().toUpperCase();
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
    []
  );

  const commitEdit = useCallback(
    (move: "down" | "up" | "right" | "left" | "stay" = "stay") => {
      setEditing((ed) => {
        if (!ed) return null;
        const col = activeColsRef.current[ed.c];
        const row = visibleRef.current[ed.r];
        if (row && col.editable) {
          const value = ed.value;
          const key = col.key;
          setRows((prev) =>
            prev.map((r) => {
              if (r.id !== row.id) return r;
              const updated = { ...r };
              if (key === "symbol") updated.symbol = value.trim().toUpperCase();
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
            void refreshQuotes([
              quoteSymbolFor({ ...row, symbol: value.trim().toUpperCase() }),
            ]);
          }
        }
        return null;
      });
      setSel((s) => {
        const maxR = visibleRef.current.length - 1;
        const maxC = activeColsRef.current.length - 1;
        let { r, c } = s;
        if (move === "down") r = Math.min(maxR, r + 1);
        if (move === "up") r = Math.max(0, r - 1);
        if (move === "right") c = Math.min(maxC, c + 1);
        if (move === "left") c = Math.max(0, c - 1);
        return { r, c };
      });
      gridRef.current?.focus();
    },
    [persistCell, refreshQuotes]
  );

  const addRow = useCallback(async () => {
    setStatus("Adding row…");
    try {
      const res = await fetch("/api/holdings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: "",
          market: portfolioMarket,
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
  }, [portfolioMarket]);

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

  /* ----- Keyboard handling on the grid ----- */

  const startEditing = useCallback(
    (r: number, c: number, initial?: string) => {
      const col = activeColsRef.current[c];
      const row = visibleRef.current[r];
      if (!col?.editable || !row) return;
      setEditing({
        r,
        c,
        value: initial !== undefined ? initial : rawEditValue(row, col.key),
      });
    },
    []
  );

  const onGridKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (editing) return; // input handles its own keys
      const maxR = visibleRows.length - 1;
      const maxC = activeColsRef.current.length - 1;
      const { r, c } = sel;

      if (e.key === "ArrowDown") { e.preventDefault(); setSel({ r: Math.min(maxR, r + 1), c }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setSel({ r: Math.max(0, r - 1), c }); }
      else if (e.key === "ArrowRight") { e.preventDefault(); setSel({ r, c: Math.min(maxC, c + 1) }); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); setSel({ r, c: Math.max(0, c - 1) }); }
      else if (e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) setSel({ r, c: Math.max(0, c - 1) });
        else setSel({ r, c: Math.min(maxC, c + 1) });
      } else if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        startEditing(r, c);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const col = activeColsRef.current[c];
        const row = visibleRows[r];
        if (col.editable && row) {
          setEditing({ r, c, value: "" });
          // Commit empty immediately
          setTimeout(() => commitEdit("stay"), 0);
        }
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        startEditing(r, c, e.key);
      }
    },
    [editing, visibleRows, sel, startEditing, commitEdit]
  );

  const onInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") { e.preventDefault(); commitEdit(e.shiftKey ? "up" : "down"); }
      else if (e.key === "Tab") { e.preventDefault(); commitEdit(e.shiftKey ? "left" : "right"); }
      else if (e.key === "Escape") {
        e.preventDefault();
        setEditing(null);
        gridRef.current?.focus();
      }
    },
    [commitEdit]
  );

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing?.r, editing?.c]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Totals ----- */

  const totals = useMemo(() => {
    let cost = 0;
    let value = 0;
    let dayChange = 0;
    let hasValue = false;
    let count = 0;

    for (const row of visibleRows) {
      if (!row.symbol.trim()) continue;
      const quote = quotes[quoteSymbolFor(row)];
      const computed = computeRow(row, quote);
      count++;
      cost += computed.costBasis;
      if (computed.marketValue !== null) {
        value += computed.marketValue;
        hasValue = true;
        if (quote?.change !== null && quote?.change !== undefined) {
          dayChange += computed.qty * quote.change;
        }
      }
    }

    const marketValue = hasValue ? value : null;
    const gain = marketValue !== null ? marketValue - cost : null;
    return {
      cost,
      value: marketValue,
      gain,
      gainPct: gain !== null && cost !== 0 ? (gain / cost) * 100 : null,
      dayChange: hasValue ? dayChange : null,
      count,
    };
  }, [visibleRows, quotes]);

  const selCol = activeCols[sel.c] ?? activeCols[0];
  const selRow = visibleRows[sel.r];
  const selQuote = selRow ? quotes[quoteSymbolFor(selRow)] : undefined;
  const formulaBarValue = selRow
    ? selCol.editable
      ? rawEditValue(selRow, selCol.key)
      : displayValue(selRow, selQuote, selCol.key)
    : "";

  const openSaleDialog = () => {
    if (!selRow || !selRow.symbol.trim()) {
      setStatus("Select a holding with a symbol before recording a sale");
      return;
    }
    setSaleError("");
    setSaleDraft({
      quantity: String(num(selRow.quantity)),
      sellPrice: selQuote?.price !== null && selQuote?.price !== undefined
        ? String(selQuote.price)
        : "",
      sellDate: new Date().toISOString().slice(0, 10),
      notes: "",
    });
  };

  const recordSale = async () => {
    if (!selRow || !saleDraft) return;
    const quantity = num(saleDraft.quantity);
    const activeQuantity = num(selRow.quantity);
    const sellPrice = num(saleDraft.sellPrice);
    if (quantity <= 0 || quantity > activeQuantity) {
      setSaleError(`Quantity must be between 0 and ${fmtQty(activeQuantity)}.`);
      return;
    }
    if (!saleDraft.sellPrice.trim() || sellPrice < 0) {
      setSaleError("Enter a valid sell price.");
      return;
    }
    if (!saleDraft.sellDate) {
      setSaleError("Select the sell date.");
      return;
    }

    setRecordingSale(true);
    setSaleError("");
    try {
      const response = await fetch(`/api/holdings/${selRow.id}/sell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: selRow.name.trim() || selQuote?.shortName || selRow.symbol,
          quantity,
          sellPrice,
          sellDate: saleDraft.sellDate,
          notes: saleDraft.notes,
          currency: currencyOf(selRow, selQuote),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSaleError(result.error || "Failed to record sale");
        return;
      }

      if (result.remainingQuantity <= 0) {
        setRows((current) => current.filter((row) => row.id !== selRow.id));
      } else {
        setRows((current) =>
          current.map((row) =>
            row.id === selRow.id
              ? { ...row, quantity: String(result.remainingQuantity) }
              : row
          )
        );
      }
      setSaleDraft(null);
      setStatus(
        result.remainingQuantity <= 0
          ? `${selRow.symbol} sold and added below in Sold Shares`
          : `${fmtQty(quantity)} ${selRow.symbol} sold; ${fmtQty(result.remainingQuantity)} remain`
      );
      window.dispatchEvent(new Event(PORTFOLIO_DATA_CHANGED_EVENT));
    } catch {
      setSaleError("Could not record the sale. Check your connection.");
    } finally {
      setRecordingSale(false);
    }
  };

  const openFieldCustomizer = () => {
    setFieldDraft({
      hiddenColumns: [...activeFieldSettings.hiddenColumns],
      columnLabels: { ...activeFieldSettings.columnLabels },
    });
  };

  const saveFieldCustomizer = async () => {
    if (!fieldDraft) return;
    setSavingFields(true);
    try {
      const response = await fetch(
        `/api/portfolio-settings/${portfolioMarket}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fieldDraft),
        }
      );
      if (!response.ok) throw new Error("Failed to save field settings");
      const saved = await response.json();
      const nextSettings: FieldSettings = {
        hiddenColumns: (saved.hiddenColumns ?? []) as ColKey[],
        columnLabels: saved.columnLabels ?? {},
      };
      setFieldSettings((current) => ({
        ...current,
        [portfolioMarket]: nextSettings,
      }));
      setFieldDraft(null);
      setStatus(
        `${portfolioMarket === "INDIA" ? "India" : "US"} fields saved`
      );
    } catch {
      setStatus("Could not save field settings");
    } finally {
      setSavingFields(false);
    }
  };

  const resetFieldCustomizer = async () => {
    setSavingFields(true);
    try {
      const response = await fetch(
        `/api/portfolio-settings/${portfolioMarket}`,
        { method: "DELETE" }
      );
      if (!response.ok) throw new Error("Failed to reset field settings");
      setFieldSettings((current) => ({
        ...current,
        [portfolioMarket]: {
          hiddenColumns: [],
          columnLabels: {},
        },
      }));
      setFieldDraft({ hiddenColumns: [], columnLabels: {} });
      setStatus(
        `${portfolioMarket === "INDIA" ? "India" : "US"} fields reset`
      );
    } catch {
      setStatus("Could not reset field settings");
    } finally {
      setSavingFields(false);
    }
  };

  const totalWidth =
    ROW_NUM_W + activeCols.reduce((total, column) => total + column.width, 0);

  /* ----- Render ----- */

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#f3f2f1] text-[13px]">
      {/* Independent market dashboard header */}
      <header
        className={`relative shrink-0 overflow-hidden text-white shadow-[0_2px_10px_rgba(15,55,37,0.25)] ${
          portfolioMarket === "INDIA"
            ? "bg-gradient-to-r from-[#5a2c0b] via-[#a34f12] to-[#d97706]"
            : "bg-gradient-to-r from-[#102a56] via-[#17447d] to-[#2563a6]"
        }`}
      >
        <div className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full bg-white/10 blur-2xl" />
        <div className="relative grid grid-cols-3 items-stretch gap-1.5 px-2 py-1.5 md:grid-cols-[1.05fr_.85fr_.85fr_.85fr_1fr]">
          <div className="col-span-3 flex min-w-0 items-center gap-2 pr-1 md:col-span-1">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-lg shadow-sm backdrop-blur-sm">
              {portfolioMarket === "INDIA" ? "🇮🇳" : "🇺🇸"}
              <span className="absolute -bottom-1 -right-1 rounded-full border border-current bg-emerald-300 px-0.5 text-[7px] font-black text-[#123d2a]">
                LIVE
              </span>
            </div>
            <div className="min-w-0">
              <div className="text-[8px] font-semibold uppercase tracking-[0.14em] text-white/65">
                Independent Portfolio
              </div>
              <h1 className="truncate text-sm font-bold leading-tight">
                {portfolioMarket === "INDIA" ? "India Portfolio" : "US Portfolio"}
              </h1>
              <div className="flex items-center gap-1 text-[9px] leading-tight text-white/70">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
                Live {portfolioMarket === "INDIA" ? "NSE/BSE" : "US"} · Saved
              </div>
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.09] px-2 py-1 shadow-sm backdrop-blur-sm">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[8px] font-semibold uppercase tracking-wider text-white/65">
                Portfolio Value
              </span>
              <span className="rounded bg-white/10 px-1 py-0.5 text-[7px] font-bold text-white/80">
                {baseCcy}
              </span>
            </div>
            <div
              className="truncate text-sm font-bold leading-tight tracking-tight tabular-nums sm:text-base"
              title={totals.value !== null ? fmtMoney(totals.value, baseCcy) : undefined}
            >
              {totals.value !== null ? fmtMoney(totals.value, baseCcy) : "—"}
            </div>
            <div className="truncate text-[8px] leading-tight text-white/65">
              {totals.count} holding{totals.count === 1 ? "" : "s"} · native {baseCcy}
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.09] px-2 py-1 shadow-sm backdrop-blur-sm">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[8px] font-semibold uppercase tracking-wider text-white/65">
                Total Return
              </span>
              {totals.gainPct !== null && (
                <span
                    className={`rounded-full px-1 py-0.5 text-[7px] font-bold ${
                    totals.gainPct >= 0
                      ? "bg-emerald-300/20 text-emerald-100"
                      : "bg-red-300/20 text-red-100"
                  }`}
                >
                  {fmtPct(totals.gainPct)}
                </span>
              )}
            </div>
            <div
              className={`truncate text-sm font-bold leading-tight tracking-tight tabular-nums sm:text-base ${
                totals.gain === null
                  ? "text-white"
                  : totals.gain >= 0
                    ? "text-emerald-200"
                    : "text-red-200"
              }`}
            >
              {totals.gain !== null ? fmtMoney(totals.gain, baseCcy) : "—"}
            </div>
            <div className="truncate text-[8px] leading-tight text-white/65">
              Unrealized P&amp;L
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.09] px-2 py-1 shadow-sm backdrop-blur-sm">
            <div className="text-[8px] font-semibold uppercase tracking-wider text-white/65">
              Today&apos;s Move
            </div>
            <div
              className={`truncate text-sm font-bold leading-tight tracking-tight tabular-nums sm:text-base ${
                totals.dayChange === null
                  ? "text-white"
                  : totals.dayChange >= 0
                    ? "text-emerald-200"
                    : "text-red-200"
              }`}
            >
              {totals.dayChange !== null
                ? fmtMoney(totals.dayChange, baseCcy)
                : "—"}
            </div>
            <div className="truncate text-[8px] leading-tight text-white/65">Current session</div>
          </div>

          <div className="col-span-3 flex min-w-0 items-center rounded-lg border border-white/10 bg-black/10 p-1 backdrop-blur-sm md:col-span-1">
            <div className="flex w-full overflow-hidden rounded-md border border-white/20 bg-black/10 p-0.5 text-[9px] font-semibold">
              <button
                onClick={() => openSheet("us")}
                className={`flex-1 rounded px-2 py-1 transition-colors ${
                  portfolioMarket === "US"
                    ? "bg-white text-[#17447d] shadow-sm"
                    : "text-white hover:bg-white/10"
                }`}
              >
                🇺🇸 US
              </button>
              <button
                onClick={() => openSheet("india")}
                className={`flex-1 rounded px-2 py-1 transition-colors ${
                  portfolioMarket === "INDIA"
                    ? "bg-white text-[#a34f12] shadow-sm"
                    : "text-white hover:bg-white/10"
                }`}
              >
                🇮🇳 India
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Ribbon / toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[#d1d1d1] bg-white px-2 py-1 text-[11px]">
        <button
          onClick={addRow}
          className="rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
        >
          ＋ Add Row
        </button>
        <button
          onClick={deleteRow}
          disabled={!selRow}
          className="rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-red-400 hover:bg-red-50 disabled:opacity-40"
        >
          ✕ Delete Row
        </button>
        <button
          type="button"
          onClick={openFieldCustomizer}
          className="rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec]"
          title={`Customize ${portfolioMarket === "INDIA" ? "India" : "US"} Portfolio fields`}
        >
          ⚙ Fields
        </button>
        <button
          onClick={openSaleDialog}
          disabled={!selRow || !selRow.symbol.trim()}
          className="rounded border border-[#217346] bg-[#217346] px-2 py-1 font-semibold text-white hover:bg-[#185b38] disabled:border-slate-300 disabled:bg-slate-300"
          title="Record a full or partial sale in the Sold Shares table below"
        >
          ↗ Record Sale
        </button>
        <div className="mx-1 h-5 w-px bg-[#d1d1d1]" />
        <button
          onClick={() => refreshQuotes()}
          disabled={refreshing}
          className="shrink-0 rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec] disabled:opacity-50"
        >
          {refreshing ? "⟳ Refreshing…" : "⟳ Refresh Prices"}
        </button>
        <div className="mx-1 h-5 w-px shrink-0 bg-[#d1d1d1]" />
        <div className="order-last grid w-full min-w-0 grid-cols-2 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 sm:grid-cols-[auto_minmax(125px,1fr)_minmax(150px,1fr)_auto_auto] xl:order-none xl:w-auto xl:flex-1 xl:grid-cols-[auto_minmax(105px,.8fr)_minmax(130px,1fr)_auto_auto]">
          <span className="hidden px-1 text-[9px] font-bold uppercase tracking-wide text-slate-500 sm:block">
            Filters
          </span>
          <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Today</span>
            <select
              value={activeFilters.day}
              onChange={(event) =>
                setPerformanceFilters((current) => ({
                  ...current,
                  [portfolioMarket]: {
                    ...current[portfolioMarket],
                    day: event.target.value as DayPerformanceFilter,
                  },
                }))
              }
              className="h-6 min-w-0 w-full rounded border border-slate-300 bg-white px-1 text-[10px] font-medium text-slate-700 outline-none focus:border-[#217346]"
              title="Filter holdings by today's market move"
            >
              <option value="ANY">Any move</option>
              <option value="GAIN">▲ Gainers</option>
              <option value="LOSS">▼ Losers</option>
              <option value="FLAT">— Unchanged</option>
            </select>
          </label>
          <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-1">
            <span className="text-[10px] font-semibold text-slate-500">Overall P&amp;L</span>
            <select
              value={activeFilters.overall}
              onChange={(event) =>
                setPerformanceFilters((current) => ({
                  ...current,
                  [portfolioMarket]: {
                    ...current[portfolioMarket],
                    overall: event.target.value as OverallPerformanceFilter,
                  },
                }))
              }
              className="h-6 min-w-0 w-full rounded border border-slate-300 bg-white px-1 text-[10px] font-medium text-slate-700 outline-none focus:border-[#217346]"
              title="Filter holdings by total gain or loss since purchase"
            >
              <option value="ANY">Any return</option>
              <option value="GAIN">▲ In profit</option>
              <option value="LOSS">▼ In loss</option>
              <option value="FLAT">— Breakeven</option>
            </select>
          </label>
          <span className="rounded bg-white px-2 py-1 text-[10px] font-semibold tabular-nums text-slate-500">
            {visibleRows.length}/{marketRows.length}
          </span>
          <button
            type="button"
            disabled={
              activeFilters.day === "ANY" && activeFilters.overall === "ANY"
            }
            onClick={() =>
              setPerformanceFilters((current) => ({
                ...current,
                [portfolioMarket]: { ...DEFAULT_PERFORMANCE_FILTERS },
              }))
            }
            className="h-6 rounded px-1.5 text-[10px] font-semibold text-[#217346] hover:bg-emerald-100 disabled:text-slate-300 disabled:hover:bg-transparent"
          >
            Reset
          </button>
        </div>
        <ExportWorkbookButton onStatus={setStatus} />
        <ImportWorkbookButton onStatus={setStatus} />
        <div className="ml-auto hidden whitespace-nowrap text-[10px] text-slate-500 2xl:block">
          {lastUpdated
            ? `Prices updated ${lastUpdated.toLocaleTimeString()}`
            : "Prices not loaded yet"}
          {" · auto-refresh 60s"}
        </div>
      </div>

      {/* Formula bar */}
      <div className="flex items-center border-b border-[#d1d1d1] bg-white">
        <div className="flex h-7 w-16 items-center justify-center border-r border-[#d1d1d1] font-semibold text-slate-600">
          {selRow ? `${selCol.letter}${sel.r + 1}` : "—"}
        </div>
        <div className="flex h-7 w-8 items-center justify-center border-r border-[#d1d1d1] italic text-slate-400">
          fx
        </div>
        <div className="flex-1 truncate px-2 text-slate-700">
          {!selCol.editable && selRow ? (
            <span className="text-slate-400">
              {selCol.key === "holdingDays" && `=TODAY()-E${sel.r + 1}  →  `}
              {selCol.key === "costBasis" && `=C${sel.r + 1}*D${sel.r + 1}  →  `}
              {selCol.key === "marketValue" && `=C${sel.r + 1}*H${sel.r + 1}  →  `}
              {selCol.key === "gain" && `=J${sel.r + 1}-G${sel.r + 1}  →  `}
              {selCol.key === "gainPct" && `=K${sel.r + 1}/G${sel.r + 1}  →  `}
              {selCol.key === "livePrice" && "=LIVE_PRICE()  →  "}
              {selCol.key === "dayChangePct" && "=DAY_CHANGE()  →  "}
            </span>
          ) : null}
          {editing ? editing.value : formulaBarValue}
        </div>
      </div>

      {/* Grid */}
      <div
        className="flex-1 overflow-auto bg-white"
        onMouseDown={(event) => {
          // The embedded Sold Shares table is an independent interactive
          // region. Do not steal its focus for spreadsheet keyboard controls.
          if (
            event.target instanceof Element &&
            event.target.closest("[data-sold-shares-section]")
          ) {
            return;
          }
          gridRef.current?.focus();
        }}
      >
        <div
          ref={gridRef}
          tabIndex={0}
          onKeyDown={onGridKeyDown}
          className="outline-none"
          style={{ width: totalWidth }}
        >
          {/* Column headers */}
          <div className="sticky top-0 z-20 flex border-b border-[#c6c6c6] bg-[#e6e6e6]">
            <div
              className="sticky left-0 z-30 border-r border-[#c6c6c6] bg-[#e6e6e6]"
              style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W }}
            />
            {activeCols.map((col, ci) => (
              <div
                key={col.key}
                className={`flex flex-col items-center justify-center border-r py-0.5 ${
                  ci === 0
                    ? "sticky z-30 border-r-2 border-[#a8b8ae]"
                    : "border-[#c6c6c6]"
                } ${
                  sel.c === ci
                    ? "bg-[#cde5d8] text-[#0f5132]"
                    : ci === 0
                      ? "bg-[#e6e6e6] text-slate-600"
                      : "text-slate-600"
                }`}
                style={{
                  width: col.width,
                  minWidth: col.width,
                  ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                }}
              >
                <div className="text-[10px] font-semibold leading-none">{col.letter}</div>
                <div className="text-[11px] font-semibold leading-tight">
                  {col.label}
                  {!col.editable && (
                    <span className="ml-0.5 text-[9px] text-slate-400">ƒ</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Data rows */}
          {loading ? (
            <div className="p-6 text-slate-500">Loading portfolio…</div>
          ) : visibleRows.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              <div className="mb-1 text-xl">
                {marketRows.length > 0
                  ? "🔎"
                  : portfolioMarket === "INDIA"
                    ? "🇮🇳"
                    : "🇺🇸"}
              </div>
              {marketRows.length > 0 ? (
                <>
                  No holdings match the selected Today and Overall P&amp;L filters.{" "}
                  <button
                    type="button"
                    onClick={() =>
                      setPerformanceFilters((current) => ({
                        ...current,
                        [portfolioMarket]: { ...DEFAULT_PERFORMANCE_FILTERS },
                      }))
                    }
                    className="font-semibold text-[#217346] underline underline-offset-2"
                  >
                    Reset filters
                  </button>
                </>
              ) : (
                <>
                  No {portfolioMarket === "INDIA" ? "Indian" : "US"} holdings yet.
                  Use <strong>Add Row</strong> below to customize this portfolio.
                </>
              )}
            </div>
          ) : (
            visibleRows.map((row, ri) => {
              const q = quotes[quoteSymbolFor(row)];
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
                  {activeCols.map((col, ci) => {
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
                        onClick={() => {
                          if (!isEditing) {
                            if (editing) commitEdit("stay");
                            setSel({ r: ri, c: ci });
                          }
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
                          isSel
                            ? `${frozen ? "z-20" : "z-[5]"} outline outline-2 -outline-offset-1 outline-[#217346]`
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
                            {col.key === "holdingDays" && held !== null && (
                              <span
                                className={`ml-1 shrink-0 rounded px-1 text-[9px] font-bold leading-4 text-white ${
                                  longTerm ? "bg-[#217346]" : "bg-amber-500"
                                }`}
                                title={
                                  longTerm
                                    ? `Long-term holding: ${held.toLocaleString("en-US")} days`
                                    : `Short-term holding: ${held.toLocaleString("en-US")} days`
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

          {/* One native-currency total for this independent portfolio */}
          {!loading && visibleRows.length > 0 && (
            <div className="flex border-t-2 border-[#217346] bg-[#d9ede2] font-semibold">
              <div
                className="sticky left-0 z-30 flex items-center justify-center border-r border-[#c6c6c6] bg-[#cde5d8] text-[10px] text-[#0f5132]"
                style={{ width: ROW_NUM_W, minWidth: ROW_NUM_W, height: 28 }}
              >
                Σ
              </div>
              {activeCols.map((col, ci) => {
                let text = "";
                let cls = "text-[#0f5132]";
                if (col.key === "symbol") text = "TOTAL";
                else if (col.key === "name") {
                  text = `${portfolioMarket === "INDIA" ? "🇮🇳 India" : "🇺🇸 US"} Portfolio · ${baseCcy}`;
                  cls = "text-[#0f5132] font-normal text-[11px]";
                } else if (col.key === "costBasis")
                  text = fmtMoney(totals.cost, baseCcy);
                else if (col.key === "marketValue")
                  text = totals.value !== null
                    ? fmtMoney(totals.value, baseCcy)
                    : "";
                else if (col.key === "gain") {
                  text = totals.gain !== null
                    ? fmtMoney(totals.gain, baseCcy)
                    : "";
                  cls =
                    totals.gain !== null && totals.gain < 0
                      ? "text-red-600"
                      : "text-emerald-700";
                } else if (col.key === "gainPct") {
                  text = fmtPct(totals.gainPct);
                  cls =
                    totals.gainPct !== null && totals.gainPct < 0
                      ? "text-red-600"
                      : "text-emerald-700";
                }
                return (
                  <div
                    key={col.key}
                    className={`flex items-center px-1.5 tabular-nums ${
                      ci === 0
                        ? "sticky z-30 border-r-2 border-[#a8b8ae] bg-[#d9ede2]"
                        : "border-r border-[#cde5d8]"
                    } ${
                      col.align === "right" ? "justify-end" : "justify-start"
                    } ${cls}`}
                    style={{
                      width: col.width,
                      minWidth: col.width,
                      height: 28,
                      ...(ci === 0 ? { left: ROW_NUM_W } : {}),
                    }}
                  >
                    <span className="truncate">{text}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <PortfolioSoldSection />
      </div>

      {/* Status bar */}
      <div className="flex items-center gap-4 border-t border-[#d1d1d1] bg-[#217346] px-3 py-1 text-[11px] text-white">
        <span>{status}</span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm border border-white/40 bg-[#e7f6ed]" />
          Long-term (held &gt; 1 yr)
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => openSheet("us")}
            className={`rounded-t px-4 py-1 ${
              portfolioMarket === "US"
                ? "bg-white font-semibold text-[#17447d]"
                : "bg-white/15 hover:bg-white/25"
            }`}
          >
            🇺🇸 US Portfolio
          </button>
          <button
            onClick={() => openSheet("india")}
            className={`rounded-t px-4 py-1 ${
              portfolioMarket === "INDIA"
                ? "bg-white font-semibold text-[#a34f12]"
                : "bg-white/15 hover:bg-white/25"
            }`}
          >
            🇮🇳 India Portfolio
          </button>
        </div>
        <span>
          {visibleRows.length} holding{visibleRows.length === 1 ? "" : "s"}
        </span>
      </div>

      {fieldDraft && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Customize portfolio fields"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingFields) {
              setFieldDraft(null);
            }
          }}
        >
          <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <div
              className={`flex items-center px-5 py-3 text-white ${
                portfolioMarket === "INDIA" ? "bg-[#a34f12]" : "bg-[#17447d]"
              }`}
            >
              <div>
                <h2 className="text-base font-semibold">
                  Customize {portfolioMarket === "INDIA" ? "India" : "US"} Portfolio Fields
                </h2>
                <p className="text-[10px] text-white/75">
                  This layout applies only to this portfolio table
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFieldDraft(null)}
                disabled={savingFields}
                className="ml-auto rounded px-2 text-xl hover:bg-white/10 disabled:opacity-50"
                aria-label="Close field customizer"
              >
                ×
              </button>
            </div>

            <div className="overflow-y-auto p-4">
              <div className="mb-3 grid grid-cols-[72px_minmax(0,1fr)_minmax(0,1fr)] gap-2 px-2 text-[9px] font-bold uppercase tracking-wide text-slate-500">
                <span>Visible</span>
                <span>Default field</span>
                <span>Custom heading</span>
              </div>
              <div className="space-y-1">
                {COLS.map((column) => {
                  const visible =
                    column.key === "symbol" ||
                    !fieldDraft.hiddenColumns.includes(column.key);
                  return (
                    <div
                      key={column.key}
                      className={`grid grid-cols-[72px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 rounded-lg border px-2 py-1.5 ${
                        visible
                          ? "border-emerald-100 bg-emerald-50/40"
                          : "border-slate-200 bg-slate-50 opacity-70"
                      }`}
                    >
                      <label className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-600">
                        <input
                          type="checkbox"
                          checked={visible}
                          disabled={column.key === "symbol"}
                          onChange={(event) =>
                            setFieldDraft((draft) => {
                              if (!draft) return draft;
                              return {
                                ...draft,
                                hiddenColumns: event.target.checked
                                  ? draft.hiddenColumns.filter(
                                      (key) => key !== column.key
                                    )
                                  : Array.from(
                                      new Set([
                                        ...draft.hiddenColumns,
                                        column.key,
                                      ])
                                    ),
                              };
                            })
                          }
                          className="accent-[#217346]"
                        />
                        {column.key === "symbol" ? "Required" : "Show"}
                      </label>
                      <div>
                        <div className="text-xs font-semibold text-slate-700">
                          {column.label}
                        </div>
                        <div className="text-[9px] text-slate-400">
                          Column {column.letter} · {column.editable ? "editable" : "calculated"}
                        </div>
                      </div>
                      <div className="flex min-w-0 items-center gap-1">
                        <input
                          value={fieldDraft.columnLabels[column.key] ?? ""}
                          onChange={(event) =>
                            setFieldDraft((draft) =>
                              draft
                                ? {
                                    ...draft,
                                    columnLabels: {
                                      ...draft.columnLabels,
                                      [column.key]: event.target.value,
                                    },
                                  }
                                : draft
                            )
                          }
                          maxLength={30}
                          placeholder={column.label}
                          className="h-8 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 text-xs outline-none focus:border-[#217346]"
                        />
                        {fieldDraft.columnLabels[column.key] && (
                          <button
                            type="button"
                            onClick={() =>
                              setFieldDraft((draft) => {
                                if (!draft) return draft;
                                const labels = { ...draft.columnLabels };
                                delete labels[column.key];
                                return { ...draft, columnLabels: labels };
                              })
                            }
                            className="h-8 rounded px-2 text-xs text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                            title="Use default heading"
                          >
                            ↺
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <span className="text-[10px] text-slate-500">
                {COLS.length - fieldDraft.hiddenColumns.length} of {COLS.length} fields visible
              </span>
              <button
                type="button"
                onClick={resetFieldCustomizer}
                disabled={savingFields}
                className="ml-auto rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                Reset {portfolioMarket === "INDIA" ? "India" : "US"} Fields
              </button>
              <button
                type="button"
                onClick={() => setFieldDraft(null)}
                disabled={savingFields}
                className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveFieldCustomizer}
                disabled={savingFields}
                className="rounded bg-[#217346] px-4 py-2 text-xs font-semibold text-white hover:bg-[#185b38] disabled:opacity-50"
              >
                {savingFields ? "Saving…" : "Save Field Layout"}
              </button>
            </div>
          </div>
        </div>
      )}

      {saleDraft && selRow && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Record share sale"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !recordingSale) setSaleDraft(null);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-lg bg-white shadow-2xl">
            <div className="flex items-center bg-[#217346] px-5 py-3 text-white">
              <div>
                <div className="text-base font-semibold">Record Sale — {selRow.symbol}</div>
                <div className="text-[11px] text-emerald-100">
                  This creates a record in the Sold Shares table below
                </div>
              </div>
              <button
                onClick={() => setSaleDraft(null)}
                disabled={recordingSale}
                className="ml-auto rounded px-2 py-1 text-lg hover:bg-white/15 disabled:opacity-50"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 p-5">
              <div className="col-span-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <strong>{selRow.name || selQuote?.shortName || selRow.symbol}</strong>
                <span className="ml-2 text-emerald-700">
                  Active quantity: {fmtQty(num(selRow.quantity))} · Average cost:{" "}
                  {fmtMoney(num(selRow.buyPrice), currencyOf(selRow, selQuote))}
                </span>
              </div>

              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Quantity sold</span>
                <input
                  autoFocus
                  value={saleDraft.quantity}
                  inputMode="decimal"
                  onChange={(event) =>
                    setSaleDraft((draft) =>
                      draft ? { ...draft, quantity: event.target.value } : draft
                    )
                  }
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">
                  Sell price ({currencyOf(selRow, selQuote)})
                </span>
                <input
                  value={saleDraft.sellPrice}
                  inputMode="decimal"
                  onChange={(event) =>
                    setSaleDraft((draft) =>
                      draft ? { ...draft, sellPrice: event.target.value } : draft
                    )
                  }
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Sell date</span>
                <input
                  type="date"
                  value={saleDraft.sellDate}
                  onChange={(event) =>
                    setSaleDraft((draft) =>
                      draft ? { ...draft, sellDate: event.target.value } : draft
                    )
                  }
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Notes</span>
                <input
                  value={saleDraft.notes}
                  placeholder="Broker, reason, fees…"
                  onChange={(event) =>
                    setSaleDraft((draft) =>
                      draft ? { ...draft, notes: event.target.value } : draft
                    )
                  }
                  className="w-full rounded border border-slate-300 px-3 py-2 outline-none focus:border-[#217346] focus:ring-1 focus:ring-[#217346]"
                />
              </label>

              <div className="col-span-2 grid grid-cols-3 gap-2 rounded bg-slate-100 p-3 text-center">
                {(() => {
                  const ccy = currencyOf(selRow, selQuote);
                  const quantity = num(saleDraft.quantity);
                  const proceeds = quantity * num(saleDraft.sellPrice);
                  const cost = quantity * num(selRow.buyPrice);
                  const gain = proceeds - cost;
                  return (
                    <>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Cost basis</div>
                        <div className="font-semibold tabular-nums">{fmtMoney(cost, ccy)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Proceeds</div>
                        <div className="font-semibold tabular-nums">{fmtMoney(proceeds, ccy)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Realized P&L</div>
                        <div
                          className={`font-bold tabular-nums ${
                            gain >= 0 ? "text-emerald-700" : "text-red-600"
                          }`}
                        >
                          {fmtMoney(gain, ccy)}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>

              {saleError && (
                <div className="col-span-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {saleError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
              <span className="text-[11px] text-slate-500">
                {num(saleDraft.quantity) < num(selRow.quantity)
                  ? `Partial sale — ${fmtQty(
                      num(selRow.quantity) - num(saleDraft.quantity)
                    )} shares will remain active`
                  : "Full sale — this row will leave the active Portfolio"}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setSaleDraft(null)}
                  disabled={recordingSale}
                  className="rounded border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={recordSale}
                  disabled={recordingSale}
                  className="rounded bg-[#217346] px-4 py-2 font-semibold text-white hover:bg-[#185b38] disabled:opacity-50"
                >
                  {recordingSale ? "Recording…" : "Confirm Sale"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
