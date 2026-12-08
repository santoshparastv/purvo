# Development status

19 November 2026 · Version 0.14.0

## Current release

The admin portal supports direct task publishing, task reward and budget edits, and database-backed daily, streak, referral and built-in task reward settings. Saves use role checks, revision checks and audit records. Past ledger credits remain unchanged. See docs/ADMIN-PORTAL.md.


PRUVO runs as a Telegram Mini App with PostgreSQL in production and SQLite for local development. Current features include account onboarding, unique usernames, tasks, daily claims and spins, streak rewards, qualified referrals, team activity, rankings, badges, wallet ownership verification and private bug reports.

Operator-managed campaigns and reward redemptions are implemented. The broader B2B marketplace remains on the public roadmap. Wallet access is read-only after ownership verification; token issuance, conversion and payouts are not implemented.

The latest cleanup removes unused mascot styles and an obsolete logo asset, simplifies interface wording and updates the setup script to retain the current bot symbol. Welcome and referral copy remain as approved. Native invite sharing includes the logo, caption and a referral-bearing launch button; older clients retain text-link sharing.

## Validation

Run `npm run check`, `npm test` and `npm run build:vercel` for the release checks. Tests cover SQLite and embedded PostgreSQL, HTTP access, reward accounting, referral rules, notification preferences, wallet verification and DOM navigation. Network services are mocked in automated tests.

Physical-device Telegram behavior, ad inventory and external wallet availability require live checks. Passing the test suite is not an independent audit or a production capacity certification.

## Open engineering work

- Replace the global PostgreSQL reward-write lock before claiming large-scale write throughput.
- Add independently authenticated ad completion receipts before using impressions for token settlement or advertiser billing.
- Complete operational monitoring, load testing and recovery exercises against production-like infrastructure.
- Complete independent security review and any token-launch prerequisites before enabling conversion or payouts.

See README.md for the feature inventory and docs/SCALE-READINESS.md for capacity limits.
