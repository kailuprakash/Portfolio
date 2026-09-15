import ExcelJS from "exceljs";
import { asc, desc } from "drizzle-orm";
import { db } from "@/db";
import { holdings, soldShares, type Holding } from "@/db/schema";
import { getMarketQuotes, type MarketQuote } from "@/lib/market-quotes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GREEN = "FF217346";
const DARK_GREEN = "FF123D2A";
const LIGHT_GREEN = "FFE7F6ED";
const PALE_GREEN = "FFF2F8F5";
const RED = "FFDC2626";
const WHITE = "FFFFFFFF";
const BORDER = "FFD5DDD8";

type Currency = "USD" | "INR";

type NativeTotal = {
  cost: number;
  value: number;
  gain: number;
  dayChange: number;
  count: number;
};

function number(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function marketFor(symbol: string, quote?: MarketQuote): string {
  const resolved = (quote?.resolvedSymbol ?? symbol).toUpperCase();
  if (resolved.endsWith(".NS")) return "NSE";
  if (resolved.endsWith(".BO")) return "BSE";
  return "US";
}

function holdingMarket(holding: Holding): "US" | "INDIA" {
  if (holding.market === "INDIA") return "INDIA";
  const symbol = holding.symbol.toUpperCase();
  return symbol.endsWith(".NS") || symbol.endsWith(".BO") ? "INDIA" : "US";
}

function quoteSymbolForHolding(holding: Holding): string {
  const symbol = holding.symbol.trim().toUpperCase();
  if (
    holdingMarket(holding) === "INDIA" &&
    symbol &&
    !symbol.includes(".") &&
    !symbol.includes("=") &&
    !symbol.includes("-")
  ) {
    return `${symbol}.NS`;
  }
  return symbol;
}

function heldDays(buyDate: string | null, endDate = new Date()): number | null {
  if (!buyDate) return null;
  const start = new Date(`${buyDate}T00:00:00Z`);
  if (!Number.isFinite(start.getTime())) return null;
  return Math.max(0, Math.floor((endDate.getTime() - start.getTime()) / 86_400_000));
}

function excelDate(value: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function moneyFormat(currency: Currency): string {
  return currency === "INR" ? '"₹"#,##0.00;[Red]-"₹"#,##0.00' : '$#,##0.00;[Red]-$#,##0.00';
}

function setupSheet(
  worksheet: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  columns: Partial<ExcelJS.Column>[]
) {
  worksheet.columns = columns;
  worksheet.mergeCells(1, 1, 1, columns.length);
  const titleCell = worksheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 18, color: { argb: WHITE } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK_GREEN } };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  worksheet.getRow(1).height = 30;

  worksheet.mergeCells(2, 1, 2, columns.length);
  const subtitleCell = worksheet.getCell(2, 1);
  subtitleCell.value = subtitle;
  subtitleCell.font = { size: 10, color: { argb: "FFD1FAE5" } };
  subtitleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREEN } };
  subtitleCell.alignment = { vertical: "middle", horizontal: "left" };
  worksheet.getRow(2).height = 20;

  const header = worksheet.getRow(4);
  header.values = columns.map((column) =>
    Array.isArray(column.header) ? column.header.join(" ") : column.header ?? ""
  );
  header.height = 24;
  header.font = { bold: true, color: { argb: WHITE } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREEN } };
  header.alignment = { vertical: "middle", horizontal: "center" };
  header.eachCell((cell) => {
    cell.border = {
      bottom: { style: "thin", color: { argb: DARK_GREEN } },
      right: { style: "thin", color: { argb: "FF5C9C78" } },
    };
  });

  worksheet.views = [{ state: "frozen", xSplit: 1, ySplit: 4 }];
  worksheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columns.length } };
  worksheet.properties.defaultRowHeight = 20;
}

function styleDataRow(
  row: ExcelJS.Row,
  currency: Currency,
  moneyColumns: number[],
  gainColumns: number[],
  longTerm: boolean
) {
  if (longTerm) {
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT_GREEN } };
  } else if (row.number % 2 === 0) {
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: PALE_GREEN } };
  }
  row.eachCell((cell) => {
    cell.border = {
      bottom: { style: "hair", color: { argb: BORDER } },
      right: { style: "hair", color: { argb: BORDER } },
    };
    cell.alignment = { vertical: "middle" };
  });
  for (const column of moneyColumns) row.getCell(column).numFmt = moneyFormat(currency);
  for (const column of gainColumns) {
    const cell = row.getCell(column);
    const value = typeof cell.value === "number" ? cell.value : 0;
    cell.font = { bold: true, color: { argb: value >= 0 ? GREEN : RED } };
  }
}

function addNativeTotals(
  worksheet: ExcelJS.Worksheet,
  totals: Record<Currency, NativeTotal>,
  startColumn: number,
  valueColumn: number,
  gainColumn: number,
  dayColumn?: number
) {
  worksheet.addRow([]);
  for (const currency of ["USD", "INR"] as const) {
    const total = totals[currency];
    if (total.count === 0) continue;
    const row = worksheet.addRow([]);
    row.getCell(1).value = currency === "USD" ? "US TOTAL" : "INDIA TOTAL";
    row.getCell(2).value = `${total.count} holding${total.count === 1 ? "" : "s"} · native ${currency}`;
    row.getCell(startColumn).value = total.cost;
    row.getCell(valueColumn).value = total.value;
    row.getCell(gainColumn).value = total.gain;
    if (dayColumn) row.getCell(dayColumn).value = total.dayChange;
    row.font = { bold: true, color: { argb: DARK_GREEN } };
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT_GREEN } };
    for (const column of [startColumn, valueColumn, gainColumn, ...(dayColumn ? [dayColumn] : [])]) {
      row.getCell(column).numFmt = moneyFormat(currency);
    }
  }
}

function addPortfolioWorksheet(
  workbook: ExcelJS.Workbook,
  sheetName: "US Portfolio" | "India Portfolio",
  market: "US" | "INDIA",
  activeRows: Holding[],
  quotes: Record<string, MarketQuote>,
  generatedAt: Date
) {
  const currency: Currency = market === "INDIA" ? "INR" : "USD";
  const worksheet = workbook.addWorksheet(sheetName, {
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1 },
  });
  setupSheet(
    worksheet,
    `My Portfolio — ${market === "INDIA" ? "India" : "US"} Holdings`,
    `Independent ${market === "INDIA" ? "NSE/BSE" : "US"} portfolio · ${currency} · generated ${generatedAt.toLocaleString("en-IN")}`,
    [
      { header: "Symbol", key: "symbol", width: 16 },
      { header: "Company / Asset", key: "name", width: 30 },
      { header: "Market", key: "market", width: 10 },
      { header: "Currency", key: "currency", width: 10 },
      { header: "Quantity", key: "quantity", width: 12 },
      { header: "Buy Price", key: "buyPrice", width: 15 },
      { header: "Buy Date", key: "buyDate", width: 14 },
      { header: "Holding Days", key: "holdingDays", width: 14 },
      { header: "Term", key: "term", width: 9 },
      { header: "Cost Basis", key: "cost", width: 16 },
      { header: "Live Price", key: "livePrice", width: 15 },
      { header: "Day %", key: "dayPct", width: 12 },
      { header: "Market Value", key: "value", width: 17 },
      { header: "Gain / Loss", key: "gain", width: 17 },
      { header: "G/L %", key: "gainPct", width: 12 },
      { header: "Notes", key: "notes", width: 30 },
    ]
  );

  const totals: Record<Currency, NativeTotal> = {
    USD: { cost: 0, value: 0, gain: 0, dayChange: 0, count: 0 },
    INR: { cost: 0, value: 0, gain: 0, dayChange: 0, count: 0 },
  };
  for (const holding of activeRows.filter((row) => holdingMarket(row) === market)) {
    const quote = quotes[quoteSymbolForHolding(holding)];
    const quantity = number(holding.quantity);
    const buyPrice = number(holding.buyPrice);
    const cost = quantity * buyPrice;
    const livePrice = quote?.price ?? null;
    const value = livePrice !== null ? quantity * livePrice : null;
    const gain = value !== null ? value - cost : null;
    const gainPct = gain !== null && cost !== 0 ? gain / cost : null;
    const days = heldDays(holding.buyDate, generatedAt);
    const dayChange =
      quote?.change !== null && quote?.change !== undefined
        ? quantity * quote.change
        : 0;
    const total = totals[currency];
    total.count++;
    total.cost += cost;
    if (value !== null) {
      total.value += value;
      total.gain += gain ?? 0;
      total.dayChange += dayChange;
    }

    const row = worksheet.addRow({
      symbol: holding.symbol,
      name: holding.name || quote?.shortName || "",
      market: marketFor(holding.symbol, quote),
      currency,
      quantity,
      buyPrice,
      buyDate: excelDate(holding.buyDate),
      holdingDays: days,
      term: days === null ? "" : days >= 365 ? "Long Term" : "Short Term",
      cost,
      livePrice,
      dayPct:
        quote?.changePercent !== null && quote?.changePercent !== undefined
          ? quote.changePercent / 100
          : null,
      value,
      gain,
      gainPct,
      notes: holding.notes,
    });
    row.getCell(5).numFmt = "#,##0.######";
    row.getCell(7).numFmt = "yyyy-mm-dd";
    row.getCell(8).numFmt = "#,##0";
    row.getCell(12).numFmt = "0.00%;[Red]-0.00%";
    row.getCell(15).numFmt = "0.00%;[Red]-0.00%";
    styleDataRow(
      row,
      currency,
      [6, 10, 11, 13, 14],
      [14, 15],
      (days ?? 0) >= 365
    );
  }
  addNativeTotals(worksheet, totals, 10, 13, 14);
}

export async function GET() {
  try {
    const [activeRows, soldRows] = await Promise.all([
      db.select().from(holdings).orderBy(asc(holdings.sortOrder), asc(holdings.id)),
      db.select().from(soldShares).orderBy(desc(soldShares.sellDate), desc(soldShares.id)),
    ]);

    const quotes = await getMarketQuotes(activeRows.map(quoteSymbolForHolding));
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "My Portfolio";
    workbook.title = "US Portfolio, India Portfolio, and Sold Shares";
    workbook.subject = "Independent investment portfolio workbook";
    workbook.created = new Date();
    workbook.modified = new Date();
    workbook.calcProperties.fullCalcOnLoad = true;

    const generatedAt = new Date();
    addPortfolioWorksheet(
      workbook,
      "US Portfolio",
      "US",
      activeRows,
      quotes,
      generatedAt
    );
    addPortfolioWorksheet(
      workbook,
      "India Portfolio",
      "INDIA",
      activeRows,
      quotes,
      generatedAt
    );

    const soldSheet = workbook.addWorksheet("Sold Shares", {
      pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1 },
    });
    setupSheet(
      soldSheet,
      "My Portfolio — Sold Shares",
      `Realized transaction history generated ${generatedAt.toLocaleString("en-IN")}`,
      [
        { header: "Symbol", key: "symbol", width: 16 },
        { header: "Company / Asset", key: "name", width: 30 },
        { header: "Market", key: "market", width: 10 },
        { header: "Currency", key: "currency", width: 10 },
        { header: "Qty Sold", key: "quantity", width: 12 },
        { header: "Buy Price", key: "buyPrice", width: 15 },
        { header: "Buy Date", key: "buyDate", width: 14 },
        { header: "Sell Price", key: "sellPrice", width: 15 },
        { header: "Sell Date", key: "sellDate", width: 14 },
        { header: "Holding Days", key: "holdingDays", width: 14 },
        { header: "Term", key: "term", width: 9 },
        { header: "Cost Basis", key: "cost", width: 16 },
        { header: "Proceeds", key: "proceeds", width: 16 },
        { header: "Realized P&L", key: "gain", width: 17 },
        { header: "P&L %", key: "gainPct", width: 12 },
        { header: "Notes", key: "notes", width: 30 },
      ]
    );

    const soldTotals: Record<Currency, NativeTotal> = {
      USD: { cost: 0, value: 0, gain: 0, dayChange: 0, count: 0 },
      INR: { cost: 0, value: 0, gain: 0, dayChange: 0, count: 0 },
    };
    for (const sale of soldRows) {
      const currency: Currency = sale.currency === "INR" ? "INR" : "USD";
      const quantity = number(sale.quantity);
      const buyPrice = number(sale.buyPrice);
      const sellPrice = number(sale.sellPrice);
      const cost = quantity * buyPrice;
      const proceeds = quantity * sellPrice;
      const gain = proceeds - cost;
      const gainPct = cost !== 0 ? gain / cost : null;
      const soldOn = sale.sellDate ? new Date(`${sale.sellDate}T00:00:00Z`) : generatedAt;
      const days = heldDays(sale.buyDate, soldOn);
      const total = soldTotals[currency];
      total.count++;
      total.cost += cost;
      total.value += proceeds;
      total.gain += gain;

      const row = soldSheet.addRow({
        symbol: sale.symbol,
        name: sale.name,
        market: marketFor(sale.symbol),
        currency,
        quantity,
        buyPrice,
        buyDate: excelDate(sale.buyDate),
        sellPrice,
        sellDate: excelDate(sale.sellDate),
        holdingDays: days,
        term: days === null ? "" : days >= 365 ? "Long Term" : "Short Term",
        cost,
        proceeds,
        gain,
        gainPct,
        notes: sale.notes,
      });
      row.getCell(5).numFmt = "#,##0.######";
      row.getCell(7).numFmt = "yyyy-mm-dd";
      row.getCell(9).numFmt = "yyyy-mm-dd";
      row.getCell(10).numFmt = "#,##0";
      row.getCell(15).numFmt = "0.00%;[Red]-0.00%";
      styleDataRow(row, currency, [6, 8, 12, 13, 14], [14, 15], (days ?? 0) >= 365);
    }
    addNativeTotals(soldSheet, soldTotals, 12, 13, 14);

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `portfolio-workbook-${generatedAt.toISOString().slice(0, 10)}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("GET /api/export/workbook failed", error);
    return Response.json(
      { error: "Failed to generate portfolio workbook" },
      { status: 500 }
    );
  }
}
