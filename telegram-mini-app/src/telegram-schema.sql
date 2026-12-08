CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  retry_at BIGINT NOT NULL,
  completed_at BIGINT NOT NULL DEFAULT 0
);
