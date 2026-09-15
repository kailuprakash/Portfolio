"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchHit } from "@/app/api/search/route";

/**
 * Symbol cell editor with live ticker autocomplete.
 * Behaves like a normal cell input, but shows matching symbols as you type
 * and lets you pick one with the arrow keys or the mouse.
 */
export default function SymbolInput({
  value,
  market,
  align,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string;
  market: "USD" | "INR";
  align: "left" | "right";
  onChange: (v: string) => void;
  /** move: where to go after committing; picked: a chosen suggestion. */
  onCommit: (
    move: "down" | "up" | "right" | "left" | "stay",
    picked?: SearchHit
  ) => void;
  onCancel: () => void;
}) {
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Suppress the next lookup right after a suggestion is picked.
  const skipRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  // Debounced search as the user types.
  useEffect(() => {
    if (skipRef.current) {
      skipRef.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 1) {
      setHits([]);
      setOpen(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(q)}&market=${market}`
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        const list: SearchHit[] = data.hits ?? [];
        setHits(list);
        setActive(0);
        setOpen(list.length > 0);
      } catch {
        if (!cancelled) setHits([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [value, market]);

  const pick = useCallback(
    (hit: SearchHit) => {
      skipRef.current = true;
      setOpen(false);
      onChange(hit.symbol);
      onCommit("down", hit);
    },
    [onChange, onCommit]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (open && hits.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          setActive((a) => (a + 1) % hits.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          setActive((a) => (a - 1 + hits.length) % hits.length);
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          pick(hits[active]);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          return;
        }
      }
      // No dropdown open — behave like a plain cell editor.
      if (e.key === "Enter") {
        e.preventDefault();
        onCommit(e.shiftKey ? "up" : "down");
      } else if (e.key === "Tab") {
        e.preventDefault();
        onCommit(e.shiftKey ? "left" : "right");
      } else if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    },
    [open, hits, active, pick, onCommit, onCancel]
  );

  return (
    <>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // Let a click on a suggestion land before closing.
          setTimeout(() => {
            if (!boxRef.current?.matches(":hover")) onCommit("stay");
          }, 120);
        }}
        placeholder={market === "INR" ? "e.g. RELIANCE" : "e.g. AAPL"}
        className={`absolute inset-0 h-full w-full border-2 bg-white px-1 outline-none ${
          market === "INR" ? "border-[#b45309]" : "border-[#217346]"
        } ${align === "right" ? "text-right" : "text-left"}`}
      />

      {open && hits.length > 0 && (
        <div
          ref={boxRef}
          className="absolute left-0 top-full z-50 max-h-64 w-72 overflow-auto rounded-b border border-slate-300 bg-white shadow-xl"
          onMouseDown={(e) => e.preventDefault()}
        >
          {hits.map((h, i) => (
            <button
              key={`${h.symbol}-${i}`}
              onClick={() => pick(h)}
              onMouseEnter={() => setActive(i)}
              className={`flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11.5px] ${
                i === active
                  ? market === "INR"
                    ? "bg-amber-100"
                    : "bg-emerald-100"
                  : "hover:bg-slate-50"
              }`}
            >
              <span className="shrink-0 font-bold text-slate-800">
                {h.symbol}
              </span>
              {h.exchange && (
                <span className="shrink-0 rounded bg-orange-100 px-1 text-[9px] font-bold text-orange-700">
                  {h.exchange}
                </span>
              )}
              <span className="truncate text-slate-500">{h.name}</span>
              <span className="ml-auto shrink-0 text-[9px] text-slate-400">
                {h.type === "MUTUALFUND" ? "FUND" : h.type}
              </span>
            </button>
          ))}
          <div className="border-t border-slate-100 px-2 py-0.5 text-[9.5px] text-slate-400">
            ↑↓ to navigate · Enter to select · Esc to dismiss
          </div>
        </div>
      )}

      {loading && !open && (
        <span className="absolute right-1 top-1 text-[9px] text-slate-400">
          …
        </span>
      )}
    </>
  );
}
