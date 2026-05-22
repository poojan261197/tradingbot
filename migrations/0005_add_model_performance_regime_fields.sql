-- Add volatility and trend columns to model_performance_history
-- This migration is NOT idempotent - SQLite doesn't support IF NOT EXISTS for ALTER TABLE
-- In production, use a migration runner that tracks executed migrations
-- If columns already exist, this will fail safely

ALTER TABLE model_performance_history ADD COLUMN volatility TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE model_performance_history ADD COLUMN trend TEXT NOT NULL DEFAULT 'sideways';
