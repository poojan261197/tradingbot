CREATE TABLE IF NOT EXISTS strategy_evaluations (
  id INTEGER PRIMARY KEY,
  strategy TEXT NOT NULL,
  evaluated_at TEXT NOT NULL,
  window_days INTEGER NOT NULL,
  trade_count INTEGER,
  win_rate REAL,
  avg_pnl REAL,
  total_pnl REAL,
  profit_factor REAL,
  sharpe_ratio REAL,
  recommendation TEXT,
  recommendation_reason TEXT
);

CREATE INDEX IF NOT EXISTS strategy_evaluations_evaluated_at_idx
  ON strategy_evaluations(evaluated_at);

CREATE INDEX IF NOT EXISTS strategy_evaluations_strategy_idx
  ON strategy_evaluations(strategy, evaluated_at);
