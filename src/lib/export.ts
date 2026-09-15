import * as XLSX from "xlsx";

export type SheetData = {
  /** Worksheet tab name. */
  name: string;
  headers: string[];
  /** Body rows; values are pre-formatted display strings. */
  rows: string[][];
  /** Optional summary lines appended after a blank row. */
  totals?: string[][];
};

export type ExportFormat = "xlsx" | "csv";

/* ---------- Import ---------- */

export type ParsedHolding = {
  symbol: string;
  name: string;
  quantity: number;
  buyPrice: number;
  buyDate: string | null;
  notes: string;
};

export type ParsedSale = ParsedHolding & {
  sellPrice: number;
  sellDate: string | null;
  currency: string;
};

export type ImportResult = {
  holdings: ParsedHolding[];
  sales: ParsedSale[];
  /** Human-readable notes about what was skipped or inferred. */
  warnings: string[];
};

/** Strip currency symbols/commas and parse a number. */
function parseNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = parseFloat(
    String(v ?? "")
      .replace(/[^0-9.\-]/g, "")
      .trim()
  );
  return Number.isFinite(n) ? n : 0;
}

/** Normalise a header cell for fuzzy matching. */
function normHeader(h: unknown): string {
  return String(h ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Convert Excel serial dates or free text into YYYY-MM-DD. */
function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" && v > 0) {
    // Excel serial date → JS date (epoch 1899-12-30).
    const ms = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Find the index of the first column whose header matches any candidate. */
function findCol(headers: string[], candidates: string[]): number {
  for (const c of candidates) {
    const i = headers.indexOf(c);
    if (i !== -1) return i;
  }
  // fall back to "contains"
  for (const c of candidates) {
    const i = headers.findIndex((h) => h.includes(c));
    if (i !== -1) return i;
  }
  return -1;
}

function rowsFromMatrix(matrix: unknown[][]): {
  headers: string[];
  body: unknown[][];
} | null {
  // Find the header row: the first row containing a "symbol"-like cell.
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const norm = matrix[i].map(normHeader);
    if (norm.some((h) => h === "symbol" || h === "ticker" || h === "scrip")) {
      return { headers: norm, body: matrix.slice(i + 1) };
    }
  }
  return null;
}

function isTotalsRow(symbol: string): boolean {
  const s = symbol.toLowerCase();
  return (
    s.startsWith("total") ||
    s.startsWith("sub ") ||
    s.startsWith("subtotal") ||
    s.startsWith("fx rate") ||
    s.startsWith("===")
  );
}

/** Parse one worksheet matrix into holdings or sales, based on its columns. */
function parseMatrix(
  matrix: unknown[][],
  sheetName: string,
  result: ImportResult
) {
  const found = rowsFromMatrix(matrix);
  if (!found) {
    result.warnings.push(`"${sheetName}": no Symbol column found — skipped.`);
    return;
  }
  const { headers, body } = found;

  const iSym = findCol(headers, ["symbol", "ticker", "scrip"]);
  const iName = findCol(headers, ["companyasset", "company", "name", "asset"]);
  const iQty = findCol(headers, ["qtysold", "quantity", "qty", "shares", "units"]);
  const iBuy = findCol(headers, ["buyprice", "costprice", "avgprice", "purchaseprice", "buy"]);
  const iSell = findCol(headers, ["sellprice", "saleprice", "exitprice", "sell"]);
  const iBuyDate = findCol(headers, ["buydate", "purchasedate", "dateofpurchase"]);
  const iSellDate = findCol(headers, ["selldate", "saledate", "exitdate"]);
  const iNotes = findCol(headers, ["notes", "remarks", "comment"]);

  // A sheet is "sales" when it has a sell price or sell date column.
  const isSales = iSell !== -1 || iSellDate !== -1;

  let imported = 0;
  for (const raw of body) {
    if (!raw || raw.length === 0) continue;
    const symbol = String(raw[iSym] ?? "").trim().toUpperCase();
    if (!symbol || isTotalsRow(symbol)) continue;

    const quantity = iQty === -1 ? 0 : parseNum(raw[iQty]);
    const buyPrice = iBuy === -1 ? 0 : parseNum(raw[iBuy]);
    if (quantity <= 0) {
      result.warnings.push(`"${sheetName}": ${symbol} has no quantity — skipped.`);
      continue;
    }

    const base: ParsedHolding = {
      symbol,
      name: iName === -1 ? "" : String(raw[iName] ?? "").trim(),
      quantity,
      buyPrice,
      buyDate: iBuyDate === -1 ? null : parseDate(raw[iBuyDate]),
      notes: iNotes === -1 ? "" : String(raw[iNotes] ?? "").trim(),
    };

    if (isSales) {
      const sellPrice = iSell === -1 ? 0 : parseNum(raw[iSell]);
      result.sales.push({
        ...base,
        sellPrice,
        sellDate: iSellDate === -1 ? null : parseDate(raw[iSellDate]),
        currency: symbol.endsWith(".NS") || symbol.endsWith(".BO") ? "INR" : "USD",
      });
    } else {
      result.holdings.push(base);
    }
    imported++;
  }

  if (imported === 0) {
    result.warnings.push(`"${sheetName}": no importable rows found.`);
  }
}

/**
 * Parse an .xlsx or .csv file into holdings and sales.
 * Sheets are auto-detected: a sheet with a Sell Price/Date column becomes
 * sales, otherwise holdings. Header names are matched fuzzily.
 */
export async function parseImportFile(file: File): Promise<ImportResult> {
  const result: ImportResult = { holdings: [], sales: [], warnings: [] };
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: false });

  if (wb.SheetNames.length === 0) {
    result.warnings.push("File contains no sheets.");
    return result;
  }

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      blankrows: false,
      defval: "",
    });

    // A combined CSV export has "=== Section ===" markers; split on them.
    const sectionStarts: number[] = [];
    matrix.forEach((r, i) => {
      const first = String(r?.[0] ?? "");
      if (/^\s*===\s*.+\s*===\s*$/.test(first)) sectionStarts.push(i);
    });

    if (sectionStarts.length > 1) {
      sectionStarts.forEach((start, k) => {
        const end = sectionStarts[k + 1] ?? matrix.length;
        const label = String(matrix[start][0]).replace(/=/g, "").trim();
        parseMatrix(matrix.slice(start + 1, end), label || name, result);
      });
    } else {
      parseMatrix(matrix, name, result);
    }
  }

  return result;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function sheetMatrix(s: SheetData): string[][] {
  const m: string[][] = [s.headers, ...s.rows];
  if (s.totals?.length) {
    m.push([]);
    m.push(...s.totals);
  }
  return m;
}

/** Column widths sized to the longest cell in each column. */
function colWidths(matrix: string[][]): { wch: number }[] {
  const widths: number[] = [];
  for (const row of matrix) {
    row.forEach((cell, i) => {
      const len = (cell ?? "").length;
      if (len > (widths[i] ?? 0)) widths[i] = len;
    });
  }
  return widths.map((w) => ({ wch: Math.min(Math.max(w + 2, 8), 40) }));
}

/**
 * Export one or more sheets as a single file.
 * - xlsx: a real workbook with one tab per sheet
 * - csv:  one combined CSV with a titled section per sheet
 */
export function exportSheets(
  sheets: SheetData[],
  format: ExportFormat,
  baseName = "portfolio"
) {
  const stamp = new Date().toISOString().slice(0, 10);

  if (format === "csv") {
    const parts = sheets.map((s) => {
      const lines = sheetMatrix(s).map((r) => r.map(csvCell).join(","));
      return `${csvCell(`=== ${s.name} ===`)}\n${lines.join("\n")}`;
    });
    download(
      new Blob([parts.join("\n\n")], { type: "text/csv;charset=utf-8;" }),
      `${baseName}-${stamp}.csv`
    );
    return;
  }

  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const matrix = sheetMatrix(s);
    const ws = XLSX.utils.aoa_to_sheet(matrix);
    ws["!cols"] = colWidths(matrix);
    ws["!freeze"] = { xSplit: 1, ySplit: 1 };
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  download(
    new Blob([out], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    `${baseName}-${stamp}.xlsx`
  );
}
