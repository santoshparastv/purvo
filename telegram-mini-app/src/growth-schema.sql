CREATE TABLE IF NOT EXISTS referral_aliases(user_id TEXT PRIMARY KEY REFERENCES users(id),alias TEXT NOT NULL UNIQUE);
INSERT INTO referral_aliases(user_id,alias) SELECT user_id,LOWER(username) FROM accounts WHERE completed_at IS NOT NULL AND username IS NOT NULL ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS user_activity(user_id TEXT PRIMARY KEY REFERENCES users(id),last_seen BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS referral_pings(referrer_id TEXT NOT NULL REFERENCES users(id),friend_id TEXT NOT NULL REFERENCES users(id),sent_at BIGINT NOT NULL,PRIMARY KEY(referrer_id,friend_id));
CREATE INDEX IF NOT EXISTS referral_pings_time ON referral_pings(referrer_id,sent_at);

INSERT INTO user_activity(user_id,last_seen) SELECT u.id,COALESCE(MAX(v.visited_at),u.created_at) FROM users u LEFT JOIN market_visits v ON v.user_id=u.id GROUP BY u.id,u.created_at ON CONFLICT DO NOTHING;
