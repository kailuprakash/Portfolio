"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PortfolioSheet from "./PortfolioSheet";
import SoldSection, { SaleRow, buildSoldSheetData, saleCurrency } from "./SoldSection";
import SheetTabs, { TabKey } from "./SheetTabs";
import { exportSheets, type ExportFormat, type SheetData } from "@/lib/export";
import ImportDialog from "./ImportDialog";

export default function Workbook() {
  // India is the default view.
  const [tab, setTab] = useState<TabKey>("india");
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [usCount, setUsCount] = useState(0);
  const [indiaCount, setIndiaCount] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/sales");
        const data: SaleRow[] = res.ok ? await res.json() : [];
        if (!cancelled) setSales(data);
      } catch {
        /* keep empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Split sales so each portfolio shows only its own market's closed trades.
  const usSales = useMemo(
    () => sales.filter((s) => saleCurrency(s) !== "INR"),
    [sales]
  );
  const indiaSales = useMemo(
    () => sales.filter((s) => saleCurrency(s) === "INR"),
    [sales]
  );

  const handleImported = useCallback(() => {
    setReloadKey((k) => k + 1);
    setImportOpen(false);
  }, []);

  // A sale was recorded from a portfolio tab.
  const handleSold = useCallback((sale: SaleRow) => {
    setSales((prev) => [...prev, sale]);
  }, []);

  // Each portfolio sheet provides its own export data.
  const exportRefs = useRef<Record<"USD" | "INR", (() => SheetData) | null>>({
    USD: null,
    INR: null,
  });
  const makeRegisterExport = useCallback(
    (market: "USD" | "INR") => (fn: () => SheetData) => {
      exportRefs.current[market] = fn;
    },
    []
  );

  const handleExport = useCallback(
    (format: ExportFormat) => {
      const sheets: SheetData[] = [];
      const us = exportRefs.current.USD?.();
      const india = exportRefs.current.INR?.();
      if (us) sheets.push({ ...us, name: "US Holdings" });
      if (usSales.length) sheets.push(buildSoldSheetData(usSales, "US Sold"));
      if (india) sheets.push({ ...india, name: "India Holdings" });
      if (indiaSales.length)
        sheets.push(buildSoldSheetData(indiaSales, "India Sold"));
      exportSheets(sheets, format, "my-portfolio");
    },
    [usSales, indiaSales]
  );

  const tabBar = (
    <SheetTabs
      active={tab}
      onChange={setTab}
      usCount={usCount}
      indiaCount={indiaCount}
    />
  );

  const sheetProps = {
    tabBar,
    onSold: handleSold,
    onExport: handleExport,
    onImport: () => setImportOpen(true),
    reloadKey,
  };

  /** Render the sold section for a market, wired to that sheet's restore. */
  const soldSection = (
    market: "USD" | "INR",
    rows: SaleRow[],
    restore?: (s: SaleRow) => Promise<boolean>,
    lookupHolding?: (s: string) => { quantity: number; buyPrice: number } | null
  ) => (
    <SoldSection
      market={market}
      rows={rows}
      setRows={setSales}
      onRestore={restore}
      lookupHolding={lookupHolding}
      accent={
        market === "INR"
          ? {
              bar: "bg-[#b45309]",
              text: "text-[#b45309]",
              head: "bg-[#fdf0d5]",
              rowSel: "bg-[#fdf3e0]",
            }
          : {
              bar: "bg-[#8a5a00]",
              text: "text-[#8a5a00]",
              head: "bg-[#efece6]",
              rowSel: "bg-[#fdf3e0]",
            }
      }
    />
  );

  return (
    <>
      {/* Both portfolios stay mounted so each keeps its own state. */}
      <div className={tab === "india" ? "contents" : "hidden"}>
        <PortfolioSheet
          {...sheetProps}
          market="INR"
          onCountChange={setIndiaCount}
          registerExportData={makeRegisterExport("INR")}
          renderSoldSection={(restore, lookup) =>
            soldSection("INR", indiaSales, restore, lookup)
          }
          soldCount={indiaSales.length}
        />
      </div>
      <div className={tab === "us" ? "contents" : "hidden"}>
        <PortfolioSheet
          {...sheetProps}
          market="USD"
          onCountChange={setUsCount}
          registerExportData={makeRegisterExport("USD")}
          renderSoldSection={(restore, lookup) =>
            soldSection("USD", usSales, restore, lookup)
          }
          soldCount={usSales.length}
        />
      </div>
      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={handleImported}
      />
    </>
  );
}
