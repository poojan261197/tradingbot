-- Persist strategy lab backtest candidates for review and dashboard display.
CREATE TABLE IF NOT EXISTS strategy_lab_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  run_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  symbol TEXT NOT NULL,
  strategy TEXT NOT NULL,
  family TEXT NOT NULL,
  grade TEXT NOT NULL,
  robust_grade TEXT NOT NULL,
  trades INTEGER NOT NULL,
  pnl REAL NOT NULL,
  avg_pnl REAL NOT NULL,
  win_rate REAL NOT NULL,
  profit_factor REAL NOT NULL,
  sharpe_proxy REAL NOT NULL,
  max_drawdown REAL NOT NULL,
  positive_folds INTEGER NOT NULL,
  fold_count INTEGER NOT NULL,
  fold_profit_factor_min REAL NOT NULL,
  scenario_count INTEGER NOT NULL,
  positive_scenarios INTEGER NOT NULL,
  min_scenario_profit_factor REAL NOT NULL,
  min_scenario_trades INTEGER NOT NULL,
  windows_json TEXT NOT NULL,
  config_json TEXT NOT NULL,
  rationale TEXT
);

CREATE INDEX IF NOT EXISTS strategy_lab_candidates_user_timestamp_idx
  ON strategy_lab_candidates(user_id, timestamp);
CREATE INDEX IF NOT EXISTS strategy_lab_candidates_user_run_idx
  ON strategy_lab_candidates(user_id, run_id);
CREATE INDEX IF NOT EXISTS strategy_lab_candidates_user_grade_idx
  ON strategy_lab_candidates(user_id, robust_grade);
CREATE INDEX IF NOT EXISTS strategy_lab_candidates_user_symbol_strategy_idx
  ON strategy_lab_candidates(user_id, symbol, strategy);
