-- ============================================================================
--  Portfolio Manager — database schema (PostgreSQL)
--  Generated from src/db/schema.ts (Drizzle ORM)
--
--  Usage:
--    psql "postgresql://user:pass@host:5432/dbname?sslmode=require" -f schema.sql
--
--  Safe to re-run: every statement uses IF NOT EXISTS.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- holdings — open positions. One row per lot you currently own.
--   market : 'USD' (US tab) or 'INR' (India tab). Decides which sheet owns it.
--   symbol : Yahoo Finance ticker. Indian listings use .NS (NSE) or .BO (BSE).
--   custom : values for user-defined columns, keyed by custom column id,
--            e.g. {"c_broker": "Zerodha", "c_target": "1500"}
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "holdings" (
    "id"         serial PRIMARY KEY NOT NULL,
    "market"     varchar(8)     DEFAULT 'USD'      NOT NULL,
    "symbol"     varchar(20)                       NOT NULL,
    "name"       varchar(120)   DEFAULT ''         NOT NULL,
    "quantity"   numeric(18, 6) DEFAULT '0'        NOT NULL,
    "buy_price"  numeric(18, 4) DEFAULT '0'        NOT NULL,
    "buy_date"   date,
    "notes"      text           DEFAULT ''         NOT NULL,
    "custom"     jsonb          DEFAULT '{}'::jsonb NOT NULL,
    "sort_order" serial                            NOT NULL,
    "created_at" timestamp      DEFAULT now()      NOT NULL
);

-- ---------------------------------------------------------------------------
-- sales — closed positions, shown beneath the holdings table of their market.
--   Realized P&L is computed in the app as quantity * (sell_price - buy_price).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "sales" (
    "id"         serial PRIMARY KEY NOT NULL,
    "market"     varchar(8)     DEFAULT 'USD'      NOT NULL,
    "symbol"     varchar(20)                       NOT NULL,
    "name"       varchar(120)   DEFAULT ''         NOT NULL,
    "quantity"   numeric(18, 6) DEFAULT '0'        NOT NULL,
    "buy_price"  numeric(18, 4) DEFAULT '0'        NOT NULL,
    "sell_price" numeric(18, 4) DEFAULT '0'        NOT NULL,
    "currency"   varchar(8)     DEFAULT 'USD'      NOT NULL,
    "buy_date"   date,
    "sell_date"  date,
    "notes"      text           DEFAULT ''         NOT NULL,
    "custom"     jsonb          DEFAULT '{}'::jsonb NOT NULL,
    "sort_order" serial                            NOT NULL,
    "created_at" timestamp      DEFAULT now()      NOT NULL
);

-- ---------------------------------------------------------------------------
-- sheet_settings — per-market column layout (one row per market).
--   config holds: visible/hidden columns, order, widths, renamed headers and
--   user-defined fields. Shape:
--   {
--     "columns": [{"key":"symbol","visible":true,"width":96,"label":"Ticker"}],
--     "custom":  [{"id":"c_broker","label":"Broker","type":"text","width":120}]
--   }
--   custom.type is one of: 'text' | 'number' | 'date'
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "sheet_settings" (
    "market"     varchar(8) PRIMARY KEY NOT NULL,
    "config"     jsonb     DEFAULT '{}'::jsonb NOT NULL,
    "updated_at" timestamp DEFAULT now()       NOT NULL
);

-- ---------------------------------------------------------------------------
-- Indexes — the app always queries holdings/sales filtered by market.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "holdings_market_idx" ON "holdings" ("market");
CREATE INDEX IF NOT EXISTS "sales_market_idx"    ON "sales"    ("market");
CREATE INDEX IF NOT EXISTS "holdings_symbol_idx" ON "holdings" ("symbol");


-- ============================================================================
--  OPTIONAL — sample data. Delete this block if you want to start empty.
-- ============================================================================

-- INSERT INTO holdings (market, symbol, name, quantity, buy_price, buy_date, notes) VALUES
--   ('USD', 'AAPL',        'Apple Inc.',          25, 168.50, '2023-06-12', 'Core holding'),
--   ('USD', 'MSFT',        'Microsoft Corp.',     12, 310.20, '2023-09-01', ''),
--   ('USD', 'VOO',         'Vanguard S&P 500',    10, 415.00, '2024-01-05', 'Monthly DCA'),
--   ('INR', 'RELIANCE.NS', 'Reliance Industries', 20, 2450.00, '2024-03-11', 'Energy & retail'),
--   ('INR', 'TCS.NS',      'Tata Consultancy',    15, 3620.50, '2023-12-04', 'IT services'),
--   ('INR', 'HDFCBANK.NS', 'HDFC Bank',           30, 1495.25, '2024-08-22', 'Banking');

-- INSERT INTO sales (market, symbol, name, quantity, buy_price, sell_price, currency, buy_date, sell_date, notes) VALUES
--   ('USD', 'NFLX',    'Netflix Inc.',  6, 410.00,  682.40,  'USD', '2023-05-19', '2025-08-14', 'Took profit'),
--   ('INR', 'INFY.NS', 'Infosys Ltd',  40, 1580.00, 1492.75, 'INR', '2024-06-03', '2025-02-20', 'Cut loss');
