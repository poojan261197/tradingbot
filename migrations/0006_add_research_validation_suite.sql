CREATE TABLE IF NOT EXISTS research_market_bars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  symbol TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT 'stock',
  timeframe TEXT NOT NULL,
  source TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  vwap REAL,
  trade_count INTEGER,
  available_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  quality_flags_json TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS research_market_bars_unique_idx
  ON research_market_bars(user_id, symbol, timeframe, source, timestamp);

CREATE INDEX IF NOT EXISTS research_market_bars_lookup_idx
  ON research_market_bars(user_id, symbol, timeframe, source, timestamp);

CREATE INDEX IF NOT EXISTS research_market_bars_availability_idx
  ON research_market_bars(user_id, available_at);

CREATE TABLE IF NOT EXISTS research_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  category TEXT NOT NULL,
  provider TEXT NOT NULL,
  subject_key TEXT NOT NULL,
  source_id TEXT,
  event_time TEXT NOT NULL,
  available_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  quality_flags_json TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS research_events_unique_idx
  ON research_events(user_id, category, provider, subject_key, event_time);

CREATE INDEX IF NOT EXISTS research_events_lookup_idx
  ON research_events(user_id, category, subject_key, available_at);

CREATE TABLE IF NOT EXISTS strategy_experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  name TEXT NOT NULL,
  strategy TEXT NOT NULL,
  config_json TEXT NOT NULL,
  hypothesis TEXT,
  status TEXT NOT NULL DEFAULT 'research_candidate',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS strategy_experiments_user_strategy_idx
  ON strategy_experiments(user_id, strategy, created_at);

CREATE INDEX IF NOT EXISTS strategy_experiments_user_status_idx
  ON strategy_experiments(user_id, status, updated_at);

CREATE TABLE IF NOT EXISTS strategy_tournament_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  config_json TEXT NOT NULL,
  report_json TEXT,
  failure_reasons_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS strategy_tournament_runs_user_created_idx
  ON strategy_tournament_runs(user_id, created_at);

CREATE INDEX IF NOT EXISTS strategy_tournament_runs_user_status_idx
  ON strategy_tournament_runs(user_id, status, created_at);
