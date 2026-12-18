CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  retry_at BIGINT NOT NULL,
  completed_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS telegram_poll_totals (
 poll_id TEXT PRIMARY KEY, update_id BIGINT NOT NULL, updated_at BIGINT NOT NULL,
 question TEXT NOT NULL, options_json TEXT NOT NULL, total_voters INTEGER NOT NULL, closed INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS telegram_campaign_messages (
 campaign TEXT NOT NULL, telegram_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
 created_at BIGINT NOT NULL, message_id BIGINT, poll_id TEXT, photo_id TEXT, error_code INTEGER,
 PRIMARY KEY(campaign,telegram_id,kind)
);
CREATE TABLE IF NOT EXISTS telegram_expiry(
 chat_id TEXT NOT NULL,message_id BIGINT NOT NULL,due_at BIGINT NOT NULL,
 retry_at BIGINT NOT NULL DEFAULT 0,state INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(chat_id,message_id)
);
CREATE INDEX IF NOT EXISTS telegram_expiry_due ON telegram_expiry(state,due_at);
