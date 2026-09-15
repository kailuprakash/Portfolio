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
  /** True while the native calendar is open, so blur must not commit. */
  const pickerOpen = useRef(false);

  useEffect(() => {
    textRef.current?.focus({ preventScroll: true });
    textRef.current?.select();
  }, []);

  // The native picker steals window focus. When focus returns without a
  // selection (user pressed Esc or clicked away), resume text editing.
  useEffect(() => {
    const onWindowFocus = () => {
      if (!pickerOpen.current) return;
      pickerOpen.current = false;
      setTimeout(() => textRef.current?.focus({ preventScroll: true }), 0);
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, []);

  const iso = useMemo(() => parseDateInput(value), [value]);
  const invalid = touched && value.trim() !== "" && iso === null;

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    pickerOpen.current = true;
    const withPicker = el as HTMLInputElement & { showPicker?: () => void };
    try {
      if (typeof withPicker.showPicker === "function") withPicker.showPicker();
      else el.focus();
    } catch {
      el.focus();
    }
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
          // Never commit while the calendar is open — it would unmount the
          // editor and close the picker before a date can be chosen.
          setTimeout(() => {
            if (pickerOpen.current) return;
            if (document.activeElement === pickerRef.current) return;
            if (document.activeElement === textRef.current) return;
            onCommit("stay");
          }, 150);
        }}
        placeholder="DD-MM-YYYY"
        title="Type a date (DD-MM-YYYY or YYYY-MM-DD), or click 📅 / press Alt+↓ to pick"
        className={`absolute inset-0 h-full w-full border-2 bg-white py-0 pl-1 pr-6 outline-none ${
          invalid ? "border-red-500 text-red-600" : accent
        }`}
      />

      {/*
        The native date input sits on top of the calendar icon at full size,
        transparent. Clicking it opens the browser picker as a genuine user
        gesture on the element itself — far more reliable than showPicker()
        against a zero-sized node.
      */}
      <span className="pointer-events-none absolute right-0 top-0 z-20 flex h-full w-6 items-center justify-center text-[11px]">
        📅
      </span>
      <input
        ref={pickerRef}
        type="date"
        value={iso ?? ""}
        onMouseDown={() => {
          pickerOpen.current = true;
        }}
        onFocus={() => {
          pickerOpen.current = true;
        }}
        onChange={(e) => {
          setTouched(true);
          pickerOpen.current = false;
          const picked = e.target.value;
          onChange(picked);
          // Commit the chosen date once state has flushed.
          setTimeout(() => onCommit("down"), 0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            pickerOpen.current = false;
            textRef.current?.focus({ preventScroll: true });
          }
        }}
        title="Pick a date"
        className="absolute right-0 top-0 z-30 h-full w-6 cursor-pointer opacity-0"
      />

      {invalid && (
        <div className="absolute left-0 top-full z-50 whitespace-nowrap rounded-b border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] text-red-700 shadow">
          Use DD-MM-YYYY or YYYY-MM-DD
        </div>
      )}
    </>
  );
}
