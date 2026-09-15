"use client";

import { useEffect, useMemo, useRef, useState } from "react";

/** Accept several common typed forms and normalise to YYYY-MM-DD. */
export function parseDateInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  const pad = (n: number) => String(n).padStart(2, "0");
  const build = (y: number, m: number, d: number): string | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    // Reject impossible dates such as 2024-02-31.
    if (
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== m - 1 ||
      dt.getUTCDate() !== d
    )
      return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  };

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return build(+m[1], +m[2], +m[3]);

  // DD-MM-YYYY or DD/MM/YYYY (day-first, matching IN/UK convention)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return build(+m[3], +m[2], +m[1]);

  // Eight digits with no separators: try DDMMYYYY, then YYYYMMDD.
  if (/^\d{8}$/.test(s)) {
    return (
      build(+s.slice(4), +s.slice(2, 4), +s.slice(0, 2)) ??
      build(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6)) ??
      null
    );
  }

  return null;
}

/** Display helper: YYYY-MM-DD → DD MMM YYYY, e.g. 12 Jun 2023. */
export function formatDateDisplay(iso: string | null): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${m[3]} ${months[+m[2] - 1]} ${m[1]}`;
}

/**
 * Date cell editor: type freely in several formats, or use the native
 * calendar picker. Invalid input is flagged and never committed.
 */
export default function DateInput({
  value,
  accent,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string;
  accent: string;
  onChange: (v: string) => void;
  onCommit: (move: "down" | "up" | "right" | "left" | "stay") => void;
  onCancel: () => void;
}) {
  const textRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    textRef.current?.focus({ preventScroll: true });
    textRef.current?.select();
  }, []);

  const iso = useMemo(() => parseDateInput(value), [value]);
  const invalid = touched && value.trim() !== "" && iso === null;

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    // showPicker() is supported in modern browsers; click() is the fallback.
    const withPicker = el as HTMLInputElement & { showPicker?: () => void };
    if (typeof withPicker.showPicker === "function") withPicker.showPicker();
    else el.click();
  };

  return (
    <>
      <input
        ref={textRef}
        value={value}
        inputMode="numeric"
        onChange={(e) => {
          setTouched(true);
          // Allow only digits and common date separators while typing.
          onChange(e.target.value.replace(/[^0-9/.\-]/g, ""));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onCommit(e.shiftKey ? "up" : "down");
          } else if (e.key === "Tab") {
            e.preventDefault();
            onCommit(e.shiftKey ? "left" : "right");
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "ArrowDown" && e.altKey) {
            e.preventDefault();
            openPicker();
          }
        }}
        onBlur={() => {
          // Ignore blur caused by clicking the calendar button.
          setTimeout(() => {
            if (document.activeElement !== pickerRef.current) onCommit("stay");
          }, 100);
        }}
        placeholder="DD-MM-YYYY"
        title="Type a date (DD-MM-YYYY or YYYY-MM-DD) or click 📅 to pick"
        className={`absolute inset-0 h-full w-full border-2 bg-white py-0 pl-1 pr-6 outline-none ${
          invalid ? "border-red-500 text-red-600" : accent
        }`}
      />

      {/* Calendar button + hidden native date input that provides the picker */}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={openPicker}
        title="Open calendar"
        className="absolute right-0 top-0 z-10 flex h-full w-6 items-center justify-center text-[11px] hover:bg-slate-100"
      >
        📅
      </button>
      <input
        ref={pickerRef}
        type="date"
        value={iso ?? ""}
        onChange={(e) => {
          setTouched(true);
          onChange(e.target.value);
          // Picking from the calendar is an explicit choice — commit it.
          setTimeout(() => onCommit("down"), 0);
        }}
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        tabIndex={-1}
        aria-hidden
      />

      {invalid && (
        <div className="absolute left-0 top-full z-50 whitespace-nowrap rounded-b border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] text-red-700 shadow">
          Use DD-MM-YYYY or YYYY-MM-DD
        </div>
      )}
    </>
  );
}
