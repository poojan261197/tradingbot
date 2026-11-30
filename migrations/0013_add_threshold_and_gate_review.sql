ALTER TABLE strategy_evaluations
  ADD COLUMN type TEXT NOT NULL DEFAULT 'performance';

CREATE TABLE IF NOT EXISTS signal_gate_recommendation_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  recommendation_id TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  strategy TEXT NOT NULL,
  gate_action TEXT NOT NULL,
  action TEXT NOT NULL,
  action_at TEXT NOT NULL,
  applied_by TEXT NOT NULL,
  status TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  result_json TEXT
);

CREATE INDEX IF NOT EXISTS signal_gate_recommendation_actions_user_action_at_idx
  ON signal_gate_recommendation_actions(user_id, action_at);

CREATE INDEX IF NOT EXISTS signal_gate_recommendation_actions_user_recommendation_idx
  ON signal_gate_recommendation_actions(user_id, recommendation_id, action_at);
