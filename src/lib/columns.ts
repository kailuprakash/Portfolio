/** Built-in column identifiers available on a portfolio sheet. */
export type BuiltinKey =
  | "symbol"
  | "name"
  | "quantity"
  | "buyPrice"
  | "buyDate"
  | "held"
  | "costBasis"
  | "livePrice"
  | "dayChangePct"
  | "marketValue"
  | "gain"
  | "gainPct"
  | "notes";

export type CustomType = "text" | "number" | "date";

/** A user-defined column. Values live in the row's `custom` JSON blob. */
export type CustomCol = {
  id: string;
  label: string;
  type: CustomType;
  width: number;
};

/** Per-column layout override for a built-in column. */
export type ColPref = {
  key: BuiltinKey;
  visible: boolean;
  width: number;
  /** Renamed header, empty means use the default. */
  label?: string;
};

export type SheetConfig = {
  columns: ColPref[];
  custom: CustomCol[];
};

export const BUILTIN_META: Record<
  BuiltinKey,
  { label: string; width: number; editable: boolean; align: "left" | "right"; locked?: boolean }
> = {
  symbol: { label: "Symbol", width: 96, editable: true, align: "left", locked: true },
  name: { label: "Company / Asset", width: 175, editable: true, align: "left" },
  quantity: { label: "Qty", width: 88, editable: true, align: "right" },
  buyPrice: { label: "Buy Price", width: 98, editable: true, align: "right" },
  buyDate: { label: "Buy Date", width: 104, editable: true, align: "left" },
  held: { label: "Held", width: 90, editable: false, align: "right" },
  costBasis: { label: "Cost Basis", width: 108, editable: false, align: "right" },
  livePrice: { label: "Live Price", width: 98, editable: false, align: "right" },
  dayChangePct: { label: "Day %", width: 82, editable: false, align: "right" },
  marketValue: { label: "Mkt Value", width: 112, editable: false, align: "right" },
  gain: { label: "Gain / Loss", width: 112, editable: false, align: "right" },
  gainPct: { label: "G/L %", width: 82, editable: false, align: "right" },
  notes: { label: "Notes", width: 180, editable: true, align: "left" },
};

export const DEFAULT_ORDER: BuiltinKey[] = [
  "symbol",
  "name",
  "quantity",
  "buyPrice",
  "buyDate",
  "held",
  "costBasis",
  "livePrice",
  "dayChangePct",
  "marketValue",
  "gain",
  "gainPct",
  "notes",
];

export function defaultConfig(): SheetConfig {
  return {
    columns: DEFAULT_ORDER.map((key) => ({
      key,
      visible: true,
      width: BUILTIN_META[key].width,
    })),
    custom: [],
  };
}

/** Merge a stored config with defaults so new built-ins always appear. */
export function normaliseConfig(raw: unknown): SheetConfig {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<SheetConfig>;

  const stored = Array.isArray(r.columns) ? r.columns : [];
  const seen = new Set<string>();
  const columns: ColPref[] = [];

  for (const c of stored) {
    if (!c || typeof c !== "object") continue;
    const key = (c as ColPref).key;
    if (!(key in BUILTIN_META) || seen.has(key)) continue;
    seen.add(key);
    columns.push({
      key,
      visible: (c as ColPref).visible !== false,
      width:
        typeof (c as ColPref).width === "number" && (c as ColPref).width > 40
          ? (c as ColPref).width
          : BUILTIN_META[key].width,
      label:
        typeof (c as ColPref).label === "string" ? (c as ColPref).label : undefined,
    });
  }
  // Append any built-ins the stored config didn't know about.
  for (const key of DEFAULT_ORDER) {
    if (!seen.has(key)) {
      columns.push({ key, visible: true, width: BUILTIN_META[key].width });
    }
  }
  // Symbol is the frozen key column — always first and always visible.
  const symIdx = columns.findIndex((c) => c.key === "symbol");
  if (symIdx > 0) {
    const [sym] = columns.splice(symIdx, 1);
    columns.unshift(sym);
  }
  if (columns[0]) columns[0].visible = true;

  const custom: CustomCol[] = Array.isArray(r.custom)
    ? r.custom
        .filter(
          (c): c is CustomCol =>
            !!c && typeof c === "object" && typeof (c as CustomCol).id === "string"
        )
        .map<CustomCol>((c) => ({
          id: c.id,
          label: typeof c.label === "string" && c.label ? c.label : c.id,
          type:
            c.type === "number" ? "number" : c.type === "date" ? "date" : "text",
          width: typeof c.width === "number" && c.width > 40 ? c.width : 120,
        }))
        .slice(0, 12)
    : [];

  return { columns, custom };
}

/** Spreadsheet column letter for a zero-based index (A, B … Z, AA). */
export function colLetter(i: number): string {
  let s = "";
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}
