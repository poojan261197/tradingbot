CREATE TABLE IF NOT EXISTS external_broker_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  quantity REAL NOT NULL,
  asset_class TEXT NOT NULL,
  disposition TEXT NOT NULL DEFAULT 'unmanaged_external',
  reason TEXT NOT NULL,
  broker_observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS external_broker_positions_user_symbol_idx
  ON external_broker_positions(user_id, symbol, resolved_at);
