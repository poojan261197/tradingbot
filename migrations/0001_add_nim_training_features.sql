ALTER TABLE backtest_training_examples ADD COLUMN nim_sentiment_score REAL DEFAULT 0;
ALTER TABLE backtest_training_examples ADD COLUMN nim_macro_stance REAL DEFAULT 0;
ALTER TABLE backtest_training_examples ADD COLUMN nim_signal_quality REAL DEFAULT 0.5;
ALTER TABLE backtest_training_examples ADD COLUMN nim_available INTEGER DEFAULT 0;
