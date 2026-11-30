CREATE TABLE IF NOT EXISTS strategy_research_status (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  strategy_name TEXT NOT NULL,
  status TEXT NOT NULL,
  last_backtest_id INTEGER,
  last_walkforward_id INTEGER,
  last_tournament_id INTEGER,
  paper_activation_id INTEGER,
  blocking_reason TEXT,
  data_requirements TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, strategy_name)
);

CREATE INDEX IF NOT EXISTS strategy_research_status_user_status_idx
  ON strategy_research_status(user_id, status, updated_at);
