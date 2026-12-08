# PRUVO

Telegram Mini App for tasks, tPRU rewards, daily streaks, team referrals and rankings. PRUVO is developing a B2B marketplace for brands and communities. The current campaign tools support operator-managed campaigns and reward fulfilment.

## Development

Use Node.js 22.16 or newer.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000. Host and origin checks reject unconfigured hostnames. `npm run dev` restarts the backend after changes; reload the browser for frontend changes.

Copy `.env.example` to `.env` for local configuration. Without a bot token, local development uses a browser-specific sandbox account and SQLite. Sandbox accounts cannot be recovered after their session is lost and never mix with Telegram rankings. Do not expose sandbox sign-in publicly.

## Deployment

Production uses a Node HTTP handler on Vercel with managed PostgreSQL. Configure `DATABASE_URL`, `BOT_TOKEN`, `BOT_USERNAME`, an HTTPS `APP_ORIGIN`, and either `TELEGRAM_ACCESS=public` or an invitation allowlist. Keep credentials outside source control.

Bot: `@pruvo_app_bot`. Application: https://pruvo-alpha.vercel.app. Telegram authentication requires opening the Mini App through Telegram, rather than visiting the website directly.

See [Telegram deployment](docs/TELEGRAM-LAUNCH.md), [wallet configuration](docs/WALLET-SETUP.md), and [ad configuration](docs/ADS-SETUP.md).

## Application

- Accounts have stable User IDs, unique usernames, private profile details and session controls. Profile completion unlocks tasks and claims; entered identity and social details are self-declared.
- Tasks use server-side answer validation, deadlines and one-time rewards. Daily claims, spins and referral rewards use an append-only ledger with deduplication.
- Each UTC day allows five spins: the first is free and the remaining four each require a completed rewarded ad. AdsGram is the integrated provider; a house-promotion mode is available for configured environments.
- Daily claims build a 30-day streak cycle. Day 7 adds 1,000 tPRU; day 30 adds 5,000 tPRU. Missing a UTC day resets the streak.
- Permanent invite links retain the first registered username. Referrals qualify after profile completion and the mandatory TON basics task. Team cards show public usernames, activity and eligible reminder controls. See [referral rules](docs/REFERRAL-REWARDS.md).
- Rankings use earned tPRU only, with weekly and all-time periods. Legacy Knowledge records are retained for account history but are no longer awarded, displayed or used for ranking. Welcome credit is excluded. Participation is optional; the list shows the top 50 and the current user's position.
- Early Support is limited to the first 1,000 Telegram members; Early Explorer to the first 10,000. Registration order is assigned by the server.
- TON Connect verifies wallet ownership. The wallet page reads mainnet balances and recent activity; connecting a wallet does not authorize a payment.
- Bug reports are private to the reporter and authorized operators. Campaign management and reward fulfilment use separate operator interfaces.
- Roadmap dates are targets. Token issuance and tPRU conversion are not implemented; conversion terms remain unpublished.

## Admin workspace

Open `/admin` to publish tasks, edit task rewards and budgets, and update daily, streak and referral earning rules. Sign in with the existing server `PORTAL_ADMIN_KEY`. Changes apply to future earnings without a deployment; saved balances are preserved. See [admin guide](docs/ADMIN-PORTAL.md).

## Code layout

- `src/`: HTTP routes, authentication, storage, reward rules and integrations.
- `public/`: browser modules, styles and public assets.
- `api/`: Vercel entry point.
- `scripts/`: setup, build, backup and operator commands.
- `test/`: isolated API, database, accounting and browser-DOM tests.
- `docs/`: operational guidance and engineering notes.

Only explicitly allowlisted assets are publicly served. Project documents, credentials and database files are not public routes.

## Verification

```sh
npm run check
npm test
npm run build:vercel
```

Tests use temporary databases and mocked external services. They cover reward concurrency, referral qualification, session ownership, migrations, wallet signatures and browser navigation. They do not replace real-device Telegram testing or an independent security review.

For local SQLite backups, run `npm run backup`. Use the managed database provider's backup and restore workflow for production PostgreSQL.

## Engineering limits

PostgreSQL compound reward writes currently share a transaction advisory lock. This implementation has not been certified for 10,000 or one million concurrent users. See [capacity assessment](docs/SCALE-READINESS.md).

Ad completion currently relies on the client SDK report with server-side session, expiry and duplicate checks. It is not a signed proof of an ad impression. Payments, withdrawals and token conversion require additional infrastructure and review.

### Admin broadcasts

Open `/admin` → **Broadcast** to write a custom plain-text message (up to 4,000 characters), review its preview and reachable subscriber count, then confirm **Send broadcast**. Every message includes the Open PRUVO button. The history shows queued, sent, failed and skipped counts; sent means accepted by Telegram, not read.

Only authenticated admins can queue or process messages. Recipients are snapshotted from enabled Telegram subscribers plus saved Telegram app users with no subscription record. Unknown permission is shown separately and delivery is attempted, not guaranteed. Signed Mini App write permission and Telegram write-access events are automatically recorded without overriding paused updates. `/stop`, disabled updates and blocked bots are respected. This does not create an in-app inbox.

Keep the Broadcast tab open while sending. It processes up to 20 messages per batch every 15 seconds with retry delays; reopening the tab resumes the persistent queue. This version does not run a background worker when the tab is closed. Request keys prevent duplicate queue creation on retries; an ambiguous Telegram network timeout can still result in a duplicate delivery because Telegram does not provide an idempotency key for sendMessage. Deploy the updated server and public assets together. Broadcast tables are created automatically at startup for SQLite and PostgreSQL.

Admin Broadcast history also supports retrying failed/skipped recipients, preserving sent rows and excluding accounts with updates disabled. Retries record the latest Telegram error code and description; historical errors not recorded by earlier versions remain explicitly unknown until retried.

Challenge reminders use the authenticated 12:00 UTC cron during the campaign. Reachable, opted-in subscribers who have not joined receive an invitation; participants receive their outstanding challenge requirements. The button opens the challenge. Messages are deduplicated by recipient and UTC day and refreshed before delivery. Completed participants and expired reminders are suppressed. New invitations stop when fewer than seven activity days remain or enrollment is unavailable. Outside the campaign, generic check-in reminders resume. The admin Reminders report includes Challenge deliveries. An operator can run scripts/send-challenge-reminders.js with production environment variables for a read-only audience count, or add --send for an immediate delivery run.
