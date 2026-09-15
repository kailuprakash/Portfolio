import {
  pgTable,
  serial,
  varchar,
  numeric,
  date,
  text,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";

/** Open positions. `market` decides which sheet owns the row. */
export const holdings = pgTable("holdings", {
  id: serial("id").primaryKey(),
  market: varchar("market", { length: 8 }).default("USD").notNull(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  name: varchar("name", { length: 120 }).default("").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 6 })
    .default("0")
    .notNull(),
  buyPrice: numeric("buy_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  buyDate: date("buy_date"),
  notes: text("notes").default("").notNull(),
  /** Values for user-defined columns, keyed by custom column id. */
  custom: jsonb("custom").$type<Record<string, string>>().default({}).notNull(),
  sortOrder: serial("sort_order"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Closed positions, shown beneath the holdings table of their market. */
export const sales = pgTable("sales", {
  id: serial("id").primaryKey(),
  market: varchar("market", { length: 8 }).default("USD").notNull(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  name: varchar("name", { length: 120 }).default("").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 6 })
    .default("0")
    .notNull(),
  buyPrice: numeric("buy_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  sellPrice: numeric("sell_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  currency: varchar("currency", { length: 8 }).default("USD").notNull(),
  buyDate: date("buy_date"),
  sellDate: date("sell_date"),
  notes: text("notes").default("").notNull(),
  custom: jsonb("custom").$type<Record<string, string>>().default({}).notNull(),
  sortOrder: serial("sort_order"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Per-market column layout: visibility, order, widths and custom fields. */
export const sheetSettings = pgTable("sheet_settings", {
  market: varchar("market", { length: 8 }).primaryKey(),
  config: jsonb("config").$type<unknown>().default({}).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type Holding = typeof holdings.$inferSelect;
export type NewHolding = typeof holdings.$inferInsert;
export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;
export type SheetSetting = typeof sheetSettings.$inferSelect;
