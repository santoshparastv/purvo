CREATE TABLE IF NOT EXISTS referral_qualifications (
  friend_id TEXT PRIMARY KEY REFERENCES users(id),
  referrer_id TEXT NOT NULL REFERENCES users(id),
  ordinal INTEGER NOT NULL CHECK(ordinal > 0),
  bonus_points INTEGER NOT NULL CHECK(bonus_points > 0),
  qualified_at BIGINT NOT NULL,
  UNIQUE(referrer_id, ordinal)
);
CREATE TABLE IF NOT EXISTS referral_fractional (
  referrer_id TEXT PRIMARY KEY REFERENCES users(id),
  remainder_hundredths INTEGER NOT NULL DEFAULT 0 CHECK(remainder_hundredths BETWEEN 0 AND 99)
);
CREATE TABLE IF NOT EXISTS referral_commissions (
  source_event TEXT PRIMARY KEY REFERENCES ledger(event_key),
  referrer_id TEXT NOT NULL REFERENCES users(id),
  friend_id TEXT NOT NULL REFERENCES users(id),
  rate_percent INTEGER NOT NULL CHECK(rate_percent BETWEEN 1 AND 100),
  earned_points INTEGER NOT NULL CHECK(earned_points > 0),
  commission_points INTEGER NOT NULL CHECK(commission_points >= 0),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS referral_commissions_owner ON referral_commissions(referrer_id, created_at);
-- Preserve legacy rewards exactly; count those friends towards future tiers.
INSERT INTO referral_qualifications(friend_id, referrer_id, ordinal, bonus_points, qualified_at)
SELECT u.id, l.user_id,
  ROW_NUMBER() OVER(PARTITION BY l.user_id ORDER BY l.created_at,l.id), l.points,l.created_at
FROM ledger l JOIN users u ON l.event_key='referral:' || u.id AND u.referrer_id=l.user_id
WHERE l.type='referral'
ON CONFLICT DO NOTHING;
