import {
  pgTable,
  serial,
  varchar,
  numeric,
  date,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const holdings = pgTable("holdings", {
  id: serial("id").primaryKey(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  market: varchar("market", { length: 10 }).default("US").notNull(),
  name: varchar("name", { length: 120 }).default("").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 6 })
    .default("0")
    .notNull(),
  buyPrice: numeric("buy_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  buyDate: date("buy_date"),
  notes: text("notes").default("").notNull(),
  sortOrder: serial("sort_order"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const soldShares = pgTable("sold_shares", {
  id: serial("id").primaryKey(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  name: varchar("name", { length: 120 }).default("").notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 6 })
    .default("0")
    .notNull(),
  buyPrice: numeric("buy_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  buyDate: date("buy_date"),
  sellPrice: numeric("sell_price", { precision: 18, scale: 4 })
    .default("0")
    .notNull(),
  sellDate: date("sell_date"),
  currency: varchar("currency", { length: 3 }).default("USD").notNull(),
  notes: text("notes").default("").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type Holding = typeof holdings.$inferSelect;
export type NewHolding = typeof holdings.$inferInsert;
export type SoldShare = typeof soldShares.$inferSelect;
export type NewSoldShare = typeof soldShares.$inferInsert;
