CREATE TABLE IF NOT EXISTS telegram_subscribers (
  telegram_id TEXT PRIMARY KEY,
  enabled BIGINT NOT NULL DEFAULT 1,
  topic_id BIGINT,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS telegram_outbox (
  event_key TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL REFERENCES telegram_subscribers(telegram_id),
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts BIGINT NOT NULL DEFAULT 0,
  retry_at BIGINT NOT NULL,
  owner TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_outbox_due ON telegram_outbox(status,retry_at);
CREATE TABLE IF NOT EXISTS telegram_referral_intents (
  telegram_id TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL
);
