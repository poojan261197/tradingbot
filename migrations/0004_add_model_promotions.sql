CREATE TABLE IF NOT EXISTS model_promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  model_id TEXT NOT NULL,
  promoted_at TEXT NOT NULL,
  walk_forward_run_id INTEGER REFERENCES backtest_runs(id),
  win_rate REAL,
  profit_factor REAL,
  max_drawdown REAL
);

CREATE INDEX IF NOT EXISTS model_promotions_user_promoted_at_idx
  ON model_promotions(user_id, promoted_at);
