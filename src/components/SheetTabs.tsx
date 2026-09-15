"use client";

export type TabKey = "us" | "india";

export default function SheetTabs({
  active,
  onChange,
  usCount,
  indiaCount,
}: {
  active: TabKey;
  onChange: (t: TabKey) => void;
  usCount: number;
  indiaCount: number;
}) {
  const tab = (
    key: TabKey,
    label: string,
    count: number,
    title: string,
    activeCls: string
  ) => (
    <button
      key={key}
      onClick={() => onChange(key)}
      title={title}
      className={`rounded-t px-2 py-px text-[10.5px] font-semibold transition-colors ${
        active === key ? activeCls : "bg-white/15 text-white hover:bg-white/25"
      }`}
    >
      {label}
      <span
        className={`ml-1 rounded px-1 text-[9px] ${
          active === key ? "bg-black/10" : "bg-white/20 text-white"
        }`}
      >
        {count}
      </span>
    </button>
  );

  return (
    <div className="flex items-end gap-1">
      {tab(
        "india",
        "🇮🇳 India",
        indiaCount,
        "Indian (NSE/BSE) portfolio — active and inactive shares",
        "bg-white text-[#b45309]"
      )}
      {tab(
        "us",
        "🇺🇸 US",
        usCount,
        "US portfolio — active and inactive shares",
        "bg-white text-[#217346]"
      )}
    </div>
  );
}
