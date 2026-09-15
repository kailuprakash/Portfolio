import ExcelJS from "exceljs";
import { db } from "@/db";
import {
  holdings,
  soldShares,
  type NewHolding,
  type NewSoldShare,
} from "@/db/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5_000;

type ImportMode = "replace" | "append";
type HeaderMap = Map<string, number>;

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[&/]/g, " ")
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return formatDate(value) ?? "";
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      return value.result instanceof Date
        ? formatDate(value.result) ?? ""
        : String(value.result ?? "").trim();
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((item) => item.text).join("").trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
  }
  return String(value).trim();
}

function cellNumber(cell: ExcelJS.Cell): number {
  const value = cell.value;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (
    value &&
    typeof value === "object" &&
    "result" in value &&
    typeof value.result === "number"
  ) {
    return Number.isFinite(value.result) ? value.result : 0;
  }
  const text = cellText(cell).trim();
  const negative = /^\(.*\)$/.test(text);
  const parsed = Number(text.replace(/[()$₹,%\s,]/g, ""));
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}

function formatDate(value: Date): string | null {
  if (!Number.isFinite(value.getTime())) return null;
  return [
    value.getUTCFullYear(),
    String(value.getUTCMonth() + 1).padStart(2, "0"),
    String(value.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function cellDate(cell: ExcelJS.Cell): string | null {
  const value = cell.value;
  if (value instanceof Date) return formatDate(value);
  if (value && typeof value === "object" && "result" in value) {
    if (value.result instanceof Date) return formatDate(value.result);
    if (typeof value.result === "string") return parseDateText(value.result);
  }
  return parseDateText(cellText(cell));
}

function parseDateText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? formatDate(parsed) : null;
}

function findWorksheet(workbook: ExcelJS.Workbook, names: string[]) {
  const wanted = names.map(normalizeHeader);
  return workbook.worksheets.find((worksheet) =>
    wanted.includes(normalizeHeader(worksheet.name))
  );
}

function findHeader(
  worksheet: ExcelJS.Worksheet,
  requiredAliases: string[][]
): { row: number; headers: HeaderMap } | null {
  const lastRow = Math.min(worksheet.rowCount, 25);
  for (let rowNumber = 1; rowNumber <= lastRow; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const headers: HeaderMap = new Map();
    row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
      const normalized = normalizeHeader(cellText(cell));
      if (normalized) headers.set(normalized, columnNumber);
    });
    const valid = requiredAliases.every((aliases) =>
      aliases.some((alias) => headers.has(normalizeHeader(alias)))
    );
    if (valid) return { row: rowNumber, headers };
  }
  return null;
}

function columnFor(headers: HeaderMap, aliases: string[]): number | null {
  for (const alias of aliases) {
    const column = headers.get(normalizeHeader(alias));
    if (column) return column;
  }
  return null;
}

function readText(
  worksheet: ExcelJS.Worksheet,
  row: number,
  headers: HeaderMap,
  aliases: string[]
): string {
  const column = columnFor(headers, aliases);
  return column ? cellText(worksheet.getCell(row, column)) : "";
}

function readNumber(
  worksheet: ExcelJS.Worksheet,
  row: number,
  headers: HeaderMap,
  aliases: string[]
): number {
  const column = columnFor(headers, aliases);
  return column ? cellNumber(worksheet.getCell(row, column)) : 0;
}

function readDate(
  worksheet: ExcelJS.Worksheet,
  row: number,
  headers: HeaderMap,
  aliases: string[]
): string | null {
  const column = columnFor(headers, aliases);
  return column ? cellDate(worksheet.getCell(row, column)) : null;
}

function isSummarySymbol(symbol: string): boolean {
  const normalized = symbol.trim().toUpperCase();
  return (
    normalized === "TOTAL" ||
    normalized.includes("SUBTOTAL") ||
    normalized === "SUB US" ||
    normalized === "SUB IN"
  );
}

function parsePortfolioSheet(
  worksheet: ExcelJS.Worksheet,
  forcedMarket?: "US" | "INDIA"
): NewHolding[] {
  const header = findHeader(worksheet, [
    ["Symbol", "Ticker"],
    ["Quantity", "Qty"],
    ["Buy Price", "Average Price"],
  ]);
  if (!header) {
    throw new Error(
      'The "Portfolio" sheet must include Symbol, Quantity, and Buy Price columns.'
    );
  }

  const rows: NewHolding[] = [];
  for (let rowNumber = header.row + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const symbol = readText(worksheet, rowNumber, header.headers, ["Symbol", "Ticker"])
      .trim()
      .toUpperCase()
      .slice(0, 20);
    if (!symbol || isSummarySymbol(symbol)) continue;

    const marketText = readText(worksheet, rowNumber, header.headers, [
      "Portfolio Market",
      "Market",
      "Exchange",
    ]).toUpperCase();
    const market =
      forcedMarket ??
      (marketText === "INDIA" ||
      marketText === "NSE" ||
      marketText === "BSE" ||
      symbol.endsWith(".NS") ||
      symbol.endsWith(".BO")
        ? "INDIA"
        : "US");

    rows.push({
      symbol,
      market,
      name: readText(worksheet, rowNumber, header.headers, [
        "Company / Asset",
        "Company",
        "Name",
      ]).slice(0, 120),
      quantity: String(
        readNumber(worksheet, rowNumber, header.headers, ["Quantity", "Qty"])
      ),
      buyPrice: String(
        readNumber(worksheet, rowNumber, header.headers, [
          "Buy Price",
          "Average Price",
        ])
      ),
      buyDate: readDate(worksheet, rowNumber, header.headers, ["Buy Date"]),
      notes: readText(worksheet, rowNumber, header.headers, ["Notes"]),
    });
  }
  return rows;
}

function parseSoldSheet(worksheet: ExcelJS.Worksheet): NewSoldShare[] {
  const header = findHeader(worksheet, [
    ["Symbol", "Ticker"],
    ["Qty Sold", "Quantity", "Qty"],
    ["Buy Price", "Average Price"],
    ["Sell Price", "Sale Price"],
  ]);
  if (!header) {
    throw new Error(
      'The "Sold Shares" sheet must include Symbol, Qty Sold, Buy Price, and Sell Price columns.'
    );
  }

  const rows: NewSoldShare[] = [];
  for (let rowNumber = header.row + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const symbol = readText(worksheet, rowNumber, header.headers, ["Symbol", "Ticker"])
      .trim()
      .toUpperCase()
      .slice(0, 20);
    if (!symbol || isSummarySymbol(symbol)) continue;

    const currencyText = readText(worksheet, rowNumber, header.headers, [
      "Currency",
      "CCY",
    ]).toUpperCase();
    const currency =
      currencyText === "INR" ||
      symbol.endsWith(".NS") ||
      symbol.endsWith(".BO")
        ? "INR"
        : "USD";

    rows.push({
      symbol,
      name: readText(worksheet, rowNumber, header.headers, [
        "Company / Asset",
        "Company",
        "Name",
      ]).slice(0, 120),
      quantity: String(
        readNumber(worksheet, rowNumber, header.headers, [
          "Qty Sold",
          "Quantity",
          "Qty",
        ])
      ),
      buyPrice: String(
        readNumber(worksheet, rowNumber, header.headers, [
          "Buy Price",
          "Average Price",
        ])
      ),
      buyDate: readDate(worksheet, rowNumber, header.headers, ["Buy Date"]),
      sellPrice: String(
        readNumber(worksheet, rowNumber, header.headers, [
          "Sell Price",
          "Sale Price",
        ])
      ),
      sellDate: readDate(worksheet, rowNumber, header.headers, ["Sell Date"]),
      currency,
      notes: readText(worksheet, rowNumber, header.headers, ["Notes"]),
    });
  }
  return rows;
}

async function insertInChunks<T>(
  values: T[],
  insert: (chunk: T[]) => Promise<unknown>
) {
  for (let index = 0; index < values.length; index += 500) {
    await insert(values.slice(index, index + 500));
  }
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    const requestedMode = form.get("mode");
    const mode: ImportMode = requestedMode === "append" ? "append" : "replace";

    if (!(file instanceof File)) {
      return Response.json({ error: "Select an Excel workbook to import." }, { status: 400 });
    }
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      return Response.json({ error: "Only .xlsx workbook files are supported." }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      return Response.json(
        { error: "Workbook must be between 1 byte and 4 MB." },
        { status: 400 }
      );
    }

    const workbook = new ExcelJS.Workbook();
    const uploadBuffer = Buffer.from(await file.arrayBuffer());
    await workbook.xlsx.load(
      uploadBuffer as unknown as Parameters<typeof workbook.xlsx.load>[0]
    );
    const legacyPortfolioSheet = findWorksheet(workbook, ["Portfolio"]);
    const usPortfolioSheet = findWorksheet(workbook, ["US Portfolio"]);
    const indiaPortfolioSheet = findWorksheet(workbook, ["India Portfolio"]);
    const soldSheet = findWorksheet(workbook, ["Sold Shares", "Sold"]);
    const hasIndependentPortfolios = Boolean(usPortfolioSheet && indiaPortfolioSheet);
    if ((!legacyPortfolioSheet && !hasIndependentPortfolios) || !soldSheet) {
      return Response.json(
        {
          error:
            'Workbook must contain "US Portfolio", "India Portfolio", and "Sold Shares" worksheets (older "Portfolio" exports are also supported).',
        },
        { status: 400 }
      );
    }

    const portfolioRows = hasIndependentPortfolios
      ? [
          ...parsePortfolioSheet(usPortfolioSheet!, "US"),
          ...parsePortfolioSheet(indiaPortfolioSheet!, "INDIA"),
        ]
      : parsePortfolioSheet(legacyPortfolioSheet!);
    const soldRows = parseSoldSheet(soldSheet);
    if (portfolioRows.length + soldRows.length > MAX_IMPORT_ROWS) {
      return Response.json(
        { error: `Workbook contains more than ${MAX_IMPORT_ROWS.toLocaleString()} data rows.` },
        { status: 400 }
      );
    }

    await db.transaction(async (tx) => {
      if (mode === "replace") {
        await tx.delete(soldShares);
        await tx.delete(holdings);
      }
      await insertInChunks(portfolioRows, (chunk) =>
        tx.insert(holdings).values(chunk)
      );
      await insertInChunks(soldRows, (chunk) =>
        tx.insert(soldShares).values(chunk)
      );
    });

    return Response.json({
      ok: true,
      mode,
      imported: {
        portfolio: portfolioRows.length,
        soldShares: soldRows.length,
      },
    });
  } catch (error) {
    console.error("POST /api/import/workbook failed", error);
    const message =
      error instanceof Error &&
      (error.message.includes("sheet") || error.message.includes("column"))
        ? error.message
        : "Could not read this workbook. Export a fresh workbook and try again.";
    return Response.json({ error: message }, { status: 400 });
  }
}
