CREATE TABLE IF NOT EXISTS paper_order_telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  broker_order_id TEXT,
  client_order_id TEXT,
  signal_timestamp TEXT,
  submitted_at TEXT,
  accepted_at TEXT,
  filled_at TEXT,
  canceled_at TEXT,
  rejected_at TEXT,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  requested_qty REAL,
  filled_qty REAL,
  requested_price REAL,
  notional_price REAL,
  avg_fill_price REAL,
  order_type TEXT,
  time_in_force TEXT,
  status TEXT NOT NULL,
  rejection_reason TEXT,
  cancel_reason TEXT,
  related_trade_id INTEGER REFERENCES trades(id),
  strategy TEXT,
  config_json TEXT,
  activation_id INTEGER,
  macro_regime TEXT,
  event_context_json TEXT,
  raw_broker_payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS paper_order_telemetry_broker_order_idx
  ON paper_order_telemetry(user_id, broker_order_id);

CREATE INDEX IF NOT EXISTS paper_order_telemetry_user_updated_idx
  ON paper_order_telemetry(user_id, updated_at);

CREATE INDEX IF NOT EXISTS paper_order_telemetry_symbol_status_idx
  ON paper_order_telemetry(user_id, symbol, status);
