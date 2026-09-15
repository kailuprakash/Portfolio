"use client";

import { useEffect, useState } from "react";
import {
  BUILTIN_META,
  type CustomCol,
  type CustomType,
  type SheetConfig,
  defaultConfig,
} from "@/lib/columns";

export default function ColumnSettings({
  open,
  market,
  config,
  onClose,
  onSave,
}: {
  open: boolean;
  market: "USD" | "INR";
  config: SheetConfig;
  onClose: () => void;
  onSave: (c: SheetConfig) => void;
}) {
  const [draft, setDraft] = useState<SheetConfig>(config);
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<CustomType>("text");

  useEffect(() => {
    if (open) setDraft(config);
  }, [open, config]);

  if (!open) return null;

  const isIndia = market === "INR";
  const accent = isIndia ? "#b45309" : "#217346";

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    // Index 0 is the frozen Symbol column and cannot move.
    if (i < 1 || j < 1 || j >= draft.columns.length) return;
    const cols = [...draft.columns];
    [cols[i], cols[j]] = [cols[j], cols[i]];
    setDraft({ ...draft, columns: cols });
  };

  const addCustom = () => {
    const label = newLabel.trim();
    if (!label) return;
    const id = `c_${Date.now().toString(36)}`;
    const col: CustomCol = { id, label, type: newType, width: 120 };
    setDraft({ ...draft, custom: [...draft.custom, col] });
    setNewLabel("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 px-4 py-2.5 text-white"
          style={{ background: accent }}
        >
          <span>⚙</span>
          <div>
            <div className="text-sm font-bold">
              Customize {isIndia ? "🇮🇳 India" : "🇺🇸 US"} Columns
            </div>
            <div className="text-[11px] opacity-80">
              Applies to this portfolio only
            </div>
          </div>
          <button
            onClick={onClose}
            className="ml-auto rounded px-2 text-lg leading-none hover:bg-white/20"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-auto p-3 text-[12px]">
          {/* Built-in columns */}
          <div className="mb-1 font-semibold text-slate-600">Columns</div>
          <div className="mb-4 overflow-hidden rounded border border-slate-200">
            {draft.columns.map((c, i) => {
              const meta = BUILTIN_META[c.key];
              return (
                <div
                  key={c.key}
                  className="flex items-center gap-2 border-b border-slate-100 px-2 py-1 last:border-0 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={c.visible}
                    disabled={meta.locked}
                    onChange={(e) => {
                      const cols = [...draft.columns];
                      cols[i] = { ...c, visible: e.target.checked };
                      setDraft({ ...draft, columns: cols });
                    }}
                  />
                  <input
                    value={c.label ?? meta.label}
                    onChange={(e) => {
                      const cols = [...draft.columns];
                      cols[i] = { ...c, label: e.target.value };
                      setDraft({ ...draft, columns: cols });
                    }}
                    className="min-w-0 flex-1 rounded border border-transparent px-1 py-0.5 hover:border-slate-300 focus:border-slate-400 focus:outline-none"
                  />
                  {meta.locked && (
                    <span className="shrink-0 rounded bg-slate-100 px-1 text-[9px] font-semibold text-slate-500">
                      FROZEN
                    </span>
                  )}
                  {!meta.editable && (
                    <span className="shrink-0 text-[9px] text-slate-400">ƒ</span>
                  )}
                  {c.key === "symbol" ? (
                    <span
                      className="w-14 shrink-0 text-center text-[10px] text-slate-400"
                      title="Symbol width fits the longest ticker automatically"
                    >
                      auto
                    </span>
                  ) : (
                    <input
                      type="number"
                      value={c.width}
                      min={50}
                      max={400}
                      onChange={(e) => {
                        const cols = [...draft.columns];
                        cols[i] = { ...c, width: Number(e.target.value) || meta.width };
                        setDraft({ ...draft, columns: cols });
                      }}
                      className="w-14 shrink-0 rounded border border-slate-200 px-1 py-0.5 text-right tabular-nums"
                      title="Width in pixels"
                    />
                  )}
                  <div className="flex shrink-0 flex-col leading-none">
                    <button
                      onClick={() => move(i, -1)}
                      disabled={i < 2}
                      className="px-1 text-[9px] text-slate-500 hover:text-slate-800 disabled:opacity-25"
                    >
                      ▲
                    </button>
                    <button
                      onClick={() => move(i, 1)}
                      disabled={i === 0 || i === draft.columns.length - 1}
                      className="px-1 text-[9px] text-slate-500 hover:text-slate-800 disabled:opacity-25"
                    >
                      ▼
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Custom fields */}
          <div className="mb-1 font-semibold text-slate-600">
            Your own fields{" "}
            <span className="font-normal text-slate-400">
              (e.g. Broker, Target, Sector)
            </span>
          </div>
          {draft.custom.length > 0 && (
            <div className="mb-2 overflow-hidden rounded border border-slate-200">
              {draft.custom.map((c, i) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2 border-b border-slate-100 px-2 py-1 last:border-0 hover:bg-slate-50"
                >
                  <span className="text-[10px]">✎</span>
                  <input
                    value={c.label}
                    onChange={(e) => {
                      const cs = [...draft.custom];
                      cs[i] = { ...c, label: e.target.value };
                      setDraft({ ...draft, custom: cs });
                    }}
                    className="min-w-0 flex-1 rounded border border-transparent px-1 py-0.5 hover:border-slate-300 focus:border-slate-400 focus:outline-none"
                  />
                  <select
                    value={c.type}
                    onChange={(e) => {
                      const cs = [...draft.custom];
                      cs[i] = { ...c, type: e.target.value as CustomType };
                      setDraft({ ...draft, custom: cs });
                    }}
                    className="shrink-0 rounded border border-slate-200 px-1 py-0.5"
                  >
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                  </select>
                  <input
                    type="number"
                    value={c.width}
                    min={50}
                    max={400}
                    onChange={(e) => {
                      const cs = [...draft.custom];
                      cs[i] = { ...c, width: Number(e.target.value) || 120 };
                      setDraft({ ...draft, custom: cs });
                    }}
                    className="w-14 shrink-0 rounded border border-slate-200 px-1 py-0.5 text-right tabular-nums"
                  />
                  <button
                    onClick={() =>
                      setDraft({
                        ...draft,
                        custom: draft.custom.filter((x) => x.id !== c.id),
                      })
                    }
                    className="shrink-0 rounded px-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="Remove field"
                  >
                    🗑
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-1">
            <input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addCustom()}
              placeholder="New field name…"
              className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 focus:outline-none"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as CustomType)}
              className="rounded border border-slate-300 px-1"
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <button
              onClick={addCustom}
              className="rounded px-3 py-1 font-semibold text-white"
              style={{ background: accent }}
            >
              ＋ Add
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
          <button
            onClick={() => setDraft(defaultConfig())}
            className="rounded border border-slate-300 px-2 py-1 text-[12px] font-medium text-slate-600 hover:bg-white"
          >
            Reset to default
          </button>
          <button
            onClick={onClose}
            className="ml-auto rounded border border-slate-300 px-3 py-1 text-[12px] font-medium text-slate-700 hover:bg-white"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded px-4 py-1 text-[12px] font-semibold text-white"
            style={{ background: accent }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
