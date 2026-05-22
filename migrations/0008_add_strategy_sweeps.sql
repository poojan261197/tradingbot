CREATE TABLE IF NOT EXISTS strategy_sweep_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  strategy TEXT NOT NULL,
  symbols_json TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  config_grid_json TEXT NOT NULL,
  total_variants INTEGER NOT NULL,
  completed_variants INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS strategy_sweep_runs_user_created_idx
  ON strategy_sweep_runs(user_id, created_at);

CREATE INDEX IF NOT EXISTS strategy_sweep_runs_user_status_idx
  ON strategy_sweep_runs(user_id, status, created_at);

CREATE TABLE IF NOT EXISTS strategy_sweep_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  sweep_run_id INTEGER NOT NULL REFERENCES strategy_sweep_runs(id),
  variant_index INTEGER NOT NULL,
  strategy TEXT NOT NULL,
  config_json TEXT NOT NULL,
  backtest_run_id INTEGER REFERENCES backtest_runs(id),
  tournament_run_id INTEGER REFERENCES strategy_tournament_runs(id),
  rank REAL,
  promotion_decision TEXT NOT NULL DEFAULT 'rejected',
  failure_reasons_json TEXT,
  aggregate_metrics_json TEXT,
  macro_regime_metrics_json TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS strategy_sweep_variants_sweep_idx
  ON strategy_sweep_variants(user_id, sweep_run_id, variant_index);

CREATE INDEX IF NOT EXISTS strategy_sweep_variants_decision_idx
  ON strategy_sweep_variants(user_id, promotion_decision, rank);
