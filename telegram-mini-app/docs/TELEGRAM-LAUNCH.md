# PRUVO Telegram launch — version 0.9.0

Version 0.9.0 adds AdsGram Reward block 60351 integration; activation and live impressions still depend on publisher moderation and device verification. See ADS-SETUP.md for the SDK completion trust limitation. PostgreSQL schema 10 / SQLite schema 9 preserve existing rewards.

Version 0.8.0 adds progressive referral bonuses, direct earning shares, username availability checks, a points-first leaderboard and input focus sizing fixes. PostgreSQL schema 9 and SQLite schema 8 preserve existing reward balances. Validation: 97 tests pass, including concurrent username claims and referral migration. Native Telegram/iPhone rendering still needs a device check.

Current behavior and remaining owner settings: see [TELEGRAM-BOT-SETUP.md](TELEGRAM-BOT-SETUP.md). The 0.6 deployment notes below record the earlier launch.

Bot: `pruvo_app_bot`. Its token was verified against Telegram without exposing it. Local credentials stay in `.env` and never enter the source archive.

## Implemented deployment support

The application supports PostgreSQL through `pg`, with async store and wallet methods. PostgreSQL schema version 7 contains accounts, sessions, immutable rewards, tasks, badges, reports, wallet links, spin claims, ad sessions and shared request limits. Compound transactions use a PostgreSQL transaction advisory lock to preserve once-only rewards and registration ordering across instances. This first version serializes short transactions and needs load testing before large campaigns. Local SQLite schema version 6 remains supported; guest data is not copied to production.

`api/index.js` is the Vercel handler. It requires a PostgreSQL `DATABASE_URL`, bot token and public HTTPS `APP_ORIGIN`. Local SQLite is rejected on Vercel. Only the server's static allowlist is served; local secrets, databases and operator documents are excluded from uploads. Existing non-PRUVO PostgreSQL databases are rejected instead of overwritten.

HTTPS sessions use HttpOnly, Secure, SameSite=None cookies. POST origin checks, cross-site API rejection, signed Telegram initData and single-use proofs remain enforced. Authenticated users have separate persisted rate-limit buckets; unauthenticated/authentication traffic uses a hashed source-IP bucket.

## Configuration

- `DATABASE_URL`: managed PostgreSQL connection, provided by the Neon integration.
- `BOT_TOKEN`: verified bot token, saved as an encrypted production environment variable after explicit owner approval.
- `BOT_USERNAME=pruvo_app_bot`.
- `APP_ORIGIN`: primary public HTTPS origin without trailing slash.
- `TELEGRAM_ACCESS=public`: allow any valid signed Telegram identity. Use `invite` plus numeric `TELEGRAM_ALLOWLIST` for invited access.
- `TON_NETWORK=mainnet`; optional server-only `TON_API_KEY`.

Vercel project `pruvo` is under `santoshs-projects-ccdef8d1`. Neon database `pruvo-db` was provisioned on the free plan after the owner accepted the provider terms. The owner explicitly authorized uploading the bot token to Vercel, and the encrypted production variable was saved successfully.

Production: https://pruvo-alpha.vercel.app
Deployment: `dpl_2map8CTh7DHCeffTjxyH49FPCMLf` (READY).
Telegram: https://t.me/pruvo_app_bot — use its Open PRUVO menu button.

The first build failed because Vercel requires a nonempty output directory. The build now writes a public robots.txt; application routes still use the allowlisted server handler. The second deployment succeeded. No bulk production-secret download was performed.

## Verification and remaining device checks

73 automated tests pass, including PostgreSQL query/schema compatibility using embedded PostgreSQL, two store instances issuing concurrent rewards, all five spin slots, shared rate limits, HTTPS cookie/origin checks and earlier SQLite behavior. Live health and configuration requests succeeded after the hosted PostgreSQL schema initialized. Live checks returned 200 for the app, scripts, styles, privacy page and TON Connect manifest; 401 for unauthenticated account access; 404 for local secrets and operator/source documents; 206 for video byte ranges. Guest login is disabled. These checks do not prove actual-device Telegram login, onboarding or wallet signatures. Browser video playback remains unverified in this environment.

The Telegram menu button is set to Open PRUVO with the production HTTPS URL (Telegram normalizes it with a trailing slash). BotFather's Main Mini App setting is currently disabled and must still be enabled for the profile Launch App button and `https://t.me/pruvo_app_bot?startapp`. Do not announce that link as working until configured.

Use managed PostgreSQL backups or pg_dump for production. `npm run backup` is SQLite-only and refuses to run against a PostgreSQL configuration. tPRU rewards are intended for planned PRUVO token conversion; payouts and token issuance are not implemented. The current Vercel account is Hobby; commercial use requires a suitable plan under Vercel's terms. No paid upgrade has been made.

## Start command and bot branding (0.6.1)

The bot profile photo is now the full white PRUVO wordmark on black. The same square logo is the TON Connect icon. Telegram confirmed a profile photo exists for `pruvo_app_bot` after upload.

`POST /api/telegram/webhook` accepts only the Telegram secret header derived with HMAC from the server-only bot token. This dedicated route does not require browser cookies or Origin; all other API routes retain their original checks. Private `/start` commands receive a welcome message and an inline Open PRUVO Mini App button. Group messages, unrelated commands, edits and bot messages are ignored. Replies preserve private topic IDs when present.

PostgreSQL schema 6 upgrades additively to 7, preserving accounts and rewards. SQLite upgrades to 6. The new table stores update IDs, retry leases and completion timestamps, without message text or chat IDs. Completed updates are retained for seven days to suppress duplicate deliveries. Failed deliveries and Telegram rate limits are retried; ambiguous network failures can still produce a duplicate after a lease expires, since sendMessage has no idempotency key. Blocked bots are acknowledged without repeated sends.

73 automated tests pass, including webhook authentication, origin isolation, duplicate and concurrent deliveries, retry leases, topic routing and the PostgreSQL upgrade. To configure the webhook after deployment, run `node --env-file=.env scripts/configure-telegram.js --webhook` with the production APP_ORIGIN. This preserves pending updates. `--status` reads configuration; `--profile` uploads the supplied avatar. These scripts never print tokens or private messages.

Production verification: health returned 200 and config reported 0.6.1 after deployment. Telegram confirmed the webhook is configured, its two previously pending updates cleared to zero, and no webhook error was reported. The menu button was already configured; a redundant setChatMenuButton request timed out, so it was not repeated. These checks confirm server processing, not a visual inspection of the Telegram client.

Telegram does not automatically open a Mini App when `/start` is sent. Users tap an inline or menu button. Configure the Main Mini App in BotFather using the application HTTPS URL. For a new deployment, verify that `https://t.me/pruvo_app_bot?startapp` opens the Mini App before sharing it. The loading icon can also be customized in BotFather.
