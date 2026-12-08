CREATE TABLE IF NOT EXISTS partner_google(subject TEXT PRIMARY KEY,brand_id TEXT NOT NULL UNIQUE REFERENCES market_brands(id));
CREATE TABLE IF NOT EXISTS partner_oauth_states(hash TEXT PRIMARY KEY,browser_hash TEXT NOT NULL,verifier TEXT NOT NULL,link_session_hash TEXT,expires_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS partner_oauth_expiry ON partner_oauth_states(expires_at);
