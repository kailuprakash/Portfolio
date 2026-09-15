"use client";

import { useState } from "react";

type Props = {
  onStatus?: (message: string) => void;
  className?: string;
};

export default function ExportWorkbookButton({
  onStatus,
  className = "whitespace-nowrap rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec] disabled:opacity-50",
}: Props) {
  const [exporting, setExporting] = useState(false);

  const download = async () => {
    setExporting(true);
    onStatus?.("Building US + India + Sold Shares workbook…");
    try {
      const response = await fetch("/api/export/workbook", { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Workbook export failed");
      }

      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const fileName =
        match?.[1] ??
        `portfolio-workbook-${new Date().toISOString().slice(0, 10)}.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      onStatus?.("Workbook exported: US Portfolio + India Portfolio + Sold Shares");
    } catch (error) {
      onStatus?.(
        error instanceof Error ? error.message : "Failed to export workbook"
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={download}
      disabled={exporting}
      className={className}
      title="Download US Portfolio, India Portfolio, and Sold Shares in one workbook"
    >
      {exporting ? "⏳ Exporting…" : "⬇ Export .xlsx"}
    </button>
  );
}
