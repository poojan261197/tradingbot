ALTER TABLE strategy_evaluations
  ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS strategy_evaluations_user_evaluated_at_idx
  ON strategy_evaluations(user_id, evaluated_at);

CREATE INDEX IF NOT EXISTS strategy_evaluations_user_strategy_idx
  ON strategy_evaluations(user_id, strategy, evaluated_at);
