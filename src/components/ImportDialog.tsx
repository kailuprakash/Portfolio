"use client";

import { useCallback, useRef, useState } from "react";
import { parseImportFile, type ImportResult } from "@/lib/export";

export default function ImportDialog({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (counts: { holdings: number; sales: number }) => void;
}) {
  const [parsed, setParsed] = useState<ImportResult | null>(null);
  const [fileName, setFileName] = useState("");
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = useCallback(() => {
    setParsed(null);
    setFileName("");
    setError("");
    setBusy(false);
    setMode("append");
  }, []);

  const handleFile = useCallback(async (file: File) => {
    setError("");
    setBusy(true);
    try {
      const res = await parseImportFile(file);
      setFileName(file.name);
      setParsed(res);
      if (res.holdings.length === 0 && res.sales.length === 0) {
        setError(
          "No importable rows found. Make sure the file has a Symbol column plus Qty and Buy Price."
        );
      }
    } catch {
      setError("Could not read that file. Supported formats: .xlsx, .xls, .csv");
    } finally {
      setBusy(false);
    }
  }, []);

  const doImport = useCallback(async () => {
    if (!parsed) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          holdings: parsed.holdings,
          sales: parsed.sales,
          mode,
        }),
      });
      if (!res.ok) {
        setError("Import failed on the server. Please try again.");
        setBusy(false);
        return;
      }
      const data = await res.json();
      onImported(data.counts);
      reset();
      onClose();
    } catch {
      setError("Import failed — check your connection.");
      setBusy(false);
    }
  }, [parsed, mode, onImported, onClose, reset]);

  if (!open) return null;

  const total = (parsed?.holdings.length ?? 0) + (parsed?.sales.length ?? 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => {
        if (!busy) {
          reset();
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-2 bg-gradient-to-r from-[#12512f] to-[#217346] px-4 py-3 text-white">
          <span className="text-lg">⬆</span>
          <div>
            <div className="text-sm font-bold">Import Portfolio</div>
            <div className="text-[11px] text-emerald-100">
              Excel (.xlsx) or CSV — holdings and sold shares
            </div>
          </div>
          <button
            onClick={() => {
              reset();
              onClose();
            }}
            className="ml-auto rounded px-2 py-0.5 text-lg leading-none hover:bg-white/15"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="p-4 text-[13px]">
          {!parsed ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleFile(f);
                }}
                onClick={() => inputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors ${
                  dragging
                    ? "border-[#217346] bg-[#e6f2ec]"
                    : "border-slate-300 hover:border-[#217346] hover:bg-slate-50"
                }`}
              >
                <div className="text-3xl">📄</div>
                <div className="font-semibold text-slate-700">
                  {busy ? "Reading file…" : "Drop a file here, or click to browse"}
                </div>
                <div className="text-[11px] text-slate-500">
                  Accepts .xlsx, .xls and .csv — including files exported from this app
                </div>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                  e.target.value = "";
                }}
              />
              <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
                <b>Expected columns</b> (names are matched loosely):
                <br />
                Active — <i>Symbol, Company, Qty, Buy Price, Buy Date, Notes</i>
                <br />
                Inactive — same, plus <i>Sell Price</i> and <i>Sell Date</i>
              </div>
            </>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-2 rounded-md bg-[#e6f2ec] px-3 py-2">
                <span>📄</span>
                <span className="truncate font-semibold text-[#0f5132]">{fileName}</span>
                <button
                  onClick={reset}
                  className="ml-auto shrink-0 text-[11px] font-semibold text-[#217346] underline hover:no-underline"
                >
                  Choose another
                </button>
              </div>

              <div className="mb-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-200 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    📈 Active Shares
                  </div>
                  <div className="text-xl font-bold text-[#217346]">
                    {parsed.holdings.length}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    💤 Inactive Shares
                  </div>
                  <div className="text-xl font-bold text-[#8a5a00]">
                    {parsed.sales.length}
                  </div>
                </div>
              </div>

              {total > 0 && (
                <div className="mb-3 max-h-32 overflow-auto rounded-md border border-slate-200">
                  <table className="w-full text-[11px]">
                    <tbody>
                      {[...parsed.holdings, ...parsed.sales].slice(0, 30).map((r, i) => (
                        <tr key={i} className="border-b border-slate-100 last:border-0">
                          <td className="px-2 py-0.5 font-semibold text-slate-700">
                            {r.symbol}
                          </td>
                          <td className="truncate px-2 py-0.5 text-slate-500">{r.name}</td>
                          <td className="px-2 py-0.5 text-right tabular-nums text-slate-600">
                            {r.quantity}
                          </td>
                          <td className="px-2 py-0.5 text-right tabular-nums text-slate-600">
                            {r.buyPrice}
                          </td>
                          <td className="px-2 py-0.5 text-right text-slate-400">
                            {"sellPrice" in r ? "sold" : "held"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {parsed.warnings.length > 0 && (
                <div className="mb-3 max-h-20 overflow-auto rounded-md bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  {parsed.warnings.slice(0, 6).map((w, i) => (
                    <div key={i}>⚠ {w}</div>
                  ))}
                </div>
              )}

              <div className="mb-3 space-y-1">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    checked={mode === "append"}
                    onChange={() => setMode("append")}
                    className="mt-0.5"
                  />
                  <span>
                    <b>Add to my sheets</b>
                    <span className="block text-[11px] text-slate-500">
                      Keeps everything you already have.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    checked={mode === "replace"}
                    onChange={() => setMode("replace")}
                    className="mt-0.5"
                  />
                  <span>
                    <b className="text-red-700">Replace existing rows</b>
                    <span className="block text-[11px] text-slate-500">
                      Deletes current rows in the sheets being imported.
                    </span>
                  </span>
                </label>
              </div>
            </>
          )}

          {error && (
            <div className="mb-3 rounded-md bg-red-50 px-3 py-2 text-[12px] text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              onClick={() => {
                reset();
                onClose();
              }}
              disabled={busy}
              className="rounded border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              onClick={doImport}
              disabled={busy || !parsed || total === 0}
              className="rounded bg-[#217346] px-4 py-1.5 font-semibold text-white hover:bg-[#1a5c38] disabled:opacity-40"
            >
              {busy
                ? "Importing…"
                : mode === "replace"
                  ? `Replace with ${total} row${total === 1 ? "" : "s"}`
                  : `Import ${total} row${total === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
