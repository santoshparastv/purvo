CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, telegram_id TEXT UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('sandbox','telegram')),
        referral_code TEXT UNIQUE NOT NULL, referrer_id TEXT REFERENCES users(id), created_at BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS auth_replays (hash TEXT PRIMARY KEY, expires_at BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger (
        id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), event_key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL, points BIGINT NOT NULL CHECK(points > 0), knowledge BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL);
      CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id);
      
      
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), quest_id TEXT NOT NULL,
        questions TEXT NOT NULL, position BIGINT NOT NULL DEFAULT 0, score BIGINT NOT NULL DEFAULT 0,
        deadline BIGINT NOT NULL, expires_at BIGINT NOT NULL, created_at BIGINT NOT NULL, finished BIGINT NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS attempts_user ON attempts(user_id, created_at);
      CREATE TABLE IF NOT EXISTS answers (
        attempt_id TEXT NOT NULL REFERENCES attempts(id), position BIGINT NOT NULL, answer BIGINT NOT NULL,
        PRIMARY KEY(attempt_id, position));
      CREATE TABLE IF NOT EXISTS preferences (
        user_id TEXT PRIMARY KEY REFERENCES users(id), display_name TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
        avatar TEXT NOT NULL DEFAULT 'initials', theme TEXT NOT NULL DEFAULT 'dark', reduce_motion BIGINT NOT NULL DEFAULT 0,
        hide_balance BIGINT NOT NULL DEFAULT 0, time_zone TEXT NOT NULL DEFAULT 'local', leaderboard BIGINT NOT NULL DEFAULT 1,
        profile_revision BIGINT NOT NULL DEFAULT 0, settings_revision BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS accounts(
    user_id TEXT PRIMARY KEY REFERENCES users(id),public_id TEXT NOT NULL UNIQUE,username TEXT UNIQUE,
    full_name TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',twitter TEXT NOT NULL DEFAULT '',discord TEXT NOT NULL DEFAULT '',
    completed_at BIGINT,privacy_ack_at BIGINT,revision BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS member_counters(kind TEXT PRIMARY KEY,next_number BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships(user_id TEXT PRIMARY KEY REFERENCES users(id),kind TEXT NOT NULL,number BIGINT NOT NULL CHECK(number>0),UNIQUE(kind,number));
      CREATE TABLE IF NOT EXISTS bug_reports(
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,payload_hash TEXT NOT NULL,
        title TEXT NOT NULL,area TEXT NOT NULL,severity TEXT NOT NULL,steps TEXT NOT NULL,impact TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received',response TEXT NOT NULL DEFAULT '',created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,
        UNIQUE(user_id,request_key));
      CREATE INDEX IF NOT EXISTS bug_reports_owner ON bug_reports(user_id,created_at);
CREATE TABLE IF NOT EXISTS spin_claims(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,slot BIGINT NOT NULL CHECK(slot BETWEEN 1 AND 5),points BIGINT NOT NULL,event_key TEXT NOT NULL UNIQUE,ad_id TEXT,PRIMARY KEY(user_id,day,slot));
      CREATE TABLE IF NOT EXISTS spin_ads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),session_hash TEXT NOT NULL,day TEXT NOT NULL,slot BIGINT NOT NULL CHECK(slot BETWEEN 2 AND 5),started_at BIGINT NOT NULL,last_at BIGINT NOT NULL,last_position REAL NOT NULL DEFAULT 0,credited_ms BIGINT NOT NULL DEFAULT 0,sequence BIGINT NOT NULL DEFAULT -1,playing BIGINT NOT NULL DEFAULT 0,complete BIGINT NOT NULL DEFAULT 0,used BIGINT NOT NULL DEFAULT 0,expires_at BIGINT NOT NULL,UNIQUE(user_id,day,slot));
CREATE TABLE IF NOT EXISTS wallet_challenges(session_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),payload_hash TEXT NOT NULL,expires_at BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS wallets(user_id TEXT PRIMARY KEY REFERENCES users(id),address TEXT NOT NULL,network TEXT NOT NULL,friendly_address TEXT NOT NULL,verified_at BIGINT NOT NULL,UNIQUE(network,address));
CREATE UNIQUE INDEX IF NOT EXISTS accounts_username_folded ON accounts (lower(username));
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count BIGINT NOT NULL, expires_at BIGINT NOT NULL);
CREATE OR REPLACE FUNCTION reject_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Ledger entries are immutable'; END $$;
DROP TRIGGER IF EXISTS ledger_no_update ON ledger;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION reject_ledger_mutation();
CREATE TABLE IF NOT EXISTS schema_version (version BIGINT PRIMARY KEY);
INSERT INTO schema_version VALUES(12) ON CONFLICT DO NOTHING;
