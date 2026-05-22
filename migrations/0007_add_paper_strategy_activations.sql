CREATE TABLE IF NOT EXISTS paper_strategy_activations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  source_tournament_run_id INTEGER NOT NULL REFERENCES strategy_tournament_runs(id),
  source_backtest_run_id INTEGER REFERENCES backtest_runs(id),
  strategy TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'paper_active',
  activated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paused_at TEXT,
  stopped_at TEXT,
  activation_rationale TEXT NOT NULL,
  config_snapshot_json TEXT NOT NULL,
  promotion_gate_snapshot_json TEXT NOT NULL,
  latest_validation_status TEXT NOT NULL,
  notes TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (source_tournament_run_id) REFERENCES strategy_tournament_runs(id),
  FOREIGN KEY (source_backtest_run_id) REFERENCES backtest_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_paper_strategy_activations_user_status ON paper_strategy_activations(user_id, status);
CREATE INDEX IF NOT EXISTS idx_paper_strategy_activations_user_strategy ON paper_strategy_activations(user_id, strategy);
CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_strategy_activations_active_source_strategy
  ON paper_strategy_activations(user_id, source_tournament_run_id, strategy)
  WHERE status = 'paper_active';
