CREATE TABLE IF NOT EXISTS rewarded_ads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  session_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK(slot BETWEEN 2 AND 5),
  block_id TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  completed_at BIGINT,
  used INTEGER NOT NULL DEFAULT 0 CHECK(used IN (0,1)),
  UNIQUE(user_id,day,slot)
);
