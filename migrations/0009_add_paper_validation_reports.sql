CREATE TABLE IF NOT EXISTS paper_validation_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  activation_id INTEGER REFERENCES paper_strategy_activations(id),
  source_tournament_run_id INTEGER REFERENCES strategy_tournament_runs(id),
  source_backtest_run_id INTEGER REFERENCES backtest_runs(id),
  strategy TEXT NOT NULL,
  status TEXT NOT NULL,
  paper_trade_count INTEGER NOT NULL DEFAULT 0,
  expected_expectancy REAL,
  paper_expectancy REAL,
  drift_pct REAL,
  report_json TEXT NOT NULL,
  failure_reasons_json TEXT NOT NULL,
  generated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS paper_validation_reports_user_generated_idx
  ON paper_validation_reports(user_id, generated_at);

CREATE INDEX IF NOT EXISTS paper_validation_reports_activation_idx
  ON paper_validation_reports(user_id, activation_id, generated_at);

CREATE INDEX IF NOT EXISTS paper_validation_reports_status_idx
  ON paper_validation_reports(user_id, status, generated_at);
