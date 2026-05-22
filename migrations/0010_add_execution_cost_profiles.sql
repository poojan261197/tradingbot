CREATE TABLE IF NOT EXISTS execution_cost_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  source TEXT NOT NULL DEFAULT 'paper',
  scope_type TEXT NOT NULL DEFAULT 'universe',
  scope_key TEXT NOT NULL DEFAULT 'ALL',
  sample_size INTEGER NOT NULL DEFAULT 0,
  avg_slippage_bps REAL NOT NULL DEFAULT 0,
  p50_slippage_bps REAL,
  p90_slippage_bps REAL,
  p95_slippage_bps REAL,
  estimated_spread_bps REAL,
  reject_rate REAL,
  missed_rate REAL,
  generated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS execution_cost_profiles_latest_idx
  ON execution_cost_profiles(user_id, source, scope_type, scope_key, generated_at);

CREATE INDEX IF NOT EXISTS execution_cost_profiles_user_generated_idx
  ON execution_cost_profiles(user_id, generated_at);
