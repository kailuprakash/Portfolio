"use client";

import { useRef, useState } from "react";

type ImportMode = "replace" | "append";

type Props = {
  onStatus?: (message: string) => void;
  className?: string;
};

export const WORKBOOK_IMPORTED_EVENT = "portfolio-workbook-imported";

export default function ImportWorkbookButton({
  onStatus,
  className = "whitespace-nowrap rounded border border-[#c8c8c8] bg-white px-2 py-1 font-medium text-slate-700 hover:border-[#217346] hover:bg-[#e6f2ec] disabled:opacity-50",
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<ImportMode>("replace");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    if (importing) return;
    setOpen(false);
    setFile(null);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const chooseFile = (selected: File | null) => {
    setError("");
    if (!selected) {
      setFile(null);
      return;
    }
    if (!selected.name.toLowerCase().endsWith(".xlsx")) {
      setFile(null);
      setError("Select an .xlsx workbook file.");
      return;
    }
    if (selected.size > 4 * 1024 * 1024) {
      setFile(null);
      setError("Workbook must be 4 MB or smaller.");
      return;
    }
    setFile(selected);
  };

  const importWorkbook = async () => {
    if (!file) {
      setError("Choose the workbook you want to import.");
      return;
    }

    setImporting(true);
    setError("");
    onStatus?.("Importing US Portfolio + India Portfolio + Sold Shares…");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("mode", mode);
      const response = await fetch("/api/import/workbook", {
        method: "POST",
        body: form,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Workbook import failed");

      const portfolioCount = result.imported?.portfolio ?? 0;
      const soldCount = result.imported?.soldShares ?? 0;
      const message = `Imported ${portfolioCount} Portfolio and ${soldCount} Sold Shares row${
        soldCount === 1 ? "" : "s"
      }`;
      onStatus?.(message);
      window.dispatchEvent(
        new CustomEvent(WORKBOOK_IMPORTED_EVENT, { detail: result })
      );
      setOpen(false);
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
    } catch (importError) {
      const message =
        importError instanceof Error
          ? importError.message
          : "Failed to import workbook";
      setError(message);
      onStatus?.(message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
        title="Import US Portfolio, India Portfolio, and Sold Shares from Excel"
      >
        ⇧ Import .xlsx
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Import portfolio workbook"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-xl bg-white text-slate-900 shadow-2xl">
            <div className="flex items-center bg-gradient-to-r from-[#123d2a] to-[#217346] px-5 py-4 text-white">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-lg font-bold">
                ⇧
              </div>
              <div className="ml-3">
                <h2 className="text-base font-semibold">Import Portfolio Workbook</h2>
                <p className="text-[11px] text-emerald-100">
                  Imports US Portfolio, India Portfolio, and Sold Shares
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                disabled={importing}
                className="ml-auto rounded px-2 py-1 text-xl hover:bg-white/10 disabled:opacity-50"
                aria-label="Close import dialog"
              >
                ×
              </button>
            </div>

            <div className="space-y-5 p-5">
              <div>
                <label className="mb-1.5 block font-semibold text-slate-700">
                  Excel workbook
                </label>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className={`flex w-full items-center gap-3 rounded-lg border-2 border-dashed px-4 py-4 text-left transition-colors ${
                    file
                      ? "border-emerald-400 bg-emerald-50"
                      : "border-slate-300 bg-slate-50 hover:border-[#217346] hover:bg-emerald-50/40"
                  }`}
                >
                  <span className="text-2xl">{file ? "✅" : "📊"}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-slate-700">
                      {file ? file.name : "Choose an .xlsx file"}
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      {file
                        ? `${(file.size / 1024).toFixed(1)} KB · Ready to import`
                        : "Use a workbook previously exported from this app · Maximum 4 MB"}
                    </span>
                  </span>
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </div>

              <fieldset>
                <legend className="mb-2 font-semibold text-slate-700">
                  Import method
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label
                    className={`cursor-pointer rounded-lg border p-3 ${
                      mode === "replace"
                        ? "border-[#217346] bg-emerald-50 ring-1 ring-[#217346]"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="radio"
                        name="import-mode"
                        value="replace"
                        checked={mode === "replace"}
                        onChange={() => setMode("replace")}
                        className="mt-0.5 accent-[#217346]"
                      />
                      <span>
                        <span className="block font-semibold">Replace workbook</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-slate-500">
                          Restore a backup by replacing all current active and sold rows.
                        </span>
                      </span>
                    </div>
                  </label>
                  <label
                    className={`cursor-pointer rounded-lg border p-3 ${
                      mode === "append"
                        ? "border-[#217346] bg-emerald-50 ring-1 ring-[#217346]"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="radio"
                        name="import-mode"
                        value="append"
                        checked={mode === "append"}
                        onChange={() => setMode("append")}
                        className="mt-0.5 accent-[#217346]"
                      />
                      <span>
                        <span className="block font-semibold">Add to existing</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-slate-500">
                          Keep current rows and append every imported record.
                        </span>
                      </span>
                    </div>
                  </label>
                </div>
              </fieldset>

              {mode === "replace" && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-800">
                  <strong>Backup restore:</strong> current US, India, and Sold Shares data
                  will be replaced only after the uploaded workbook passes validation.
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={close}
                disabled={importing}
                className="rounded border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={importWorkbook}
                disabled={importing || !file}
                className="rounded bg-[#217346] px-4 py-2 font-semibold text-white hover:bg-[#185b38] disabled:bg-slate-300"
              >
                {importing
                  ? "Importing…"
                  : mode === "replace"
                    ? "Validate & Replace"
                    : "Validate & Add"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
