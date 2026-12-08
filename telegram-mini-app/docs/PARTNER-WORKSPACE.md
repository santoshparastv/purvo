# PRUVO partner workspace — 0.10.0

## Where features live

- Telegram Mini App: Tasks → Sponsored tasks; Home/Profile → Rewards.
- `/brands`: invitation-only partner dashboard.
- `/admin`: private operator dashboard, using a separate login/session from Telegram users.
- No admin or brand dashboard links are exposed in the user Mini App.

## Owner setup

Set `PORTAL_ADMIN_KEY` to a cryptographically random secret of at least 32 characters on the server. Never use a frontend/public variable. Log in at `/admin` with that key. Rotate the environment value and redeploy to revoke existing owner sessions. Keep it in your password manager; it controls campaign emissions, access and benefit fulfilment.

From Brands, create a brand and privately deliver its one-use access code with the `/brands` URL. Codes expire after 24 hours; sessions last 24 hours. Generate another code when a partner needs to sign in again. Disabling a brand revokes its sessions and pauses its active campaigns. Public self-registration is unavailable.

## Launch a campaign

A partner submits a product lesson, official HTTPS link, a three-option question, correct answer, reward per successful learner and total participant tPRU budget. Campaigns enter review. The owner checks content and agrees fees and rewards before activation. Only approved, active, funded-by-budget campaigns with remaining capacity appear to users. The budget is an emission limit, not an on-chain escrow or evidence of fiat payment. Referral incentives are additional platform emissions outside the participant budget.

Record only actual received USD payments in the admin payment field. This release does not collect payments, reconcile banking, send invoices or make external transfers. Zero is valid for agreed free pilots. No sample campaigns, imaginary sponsors, revenue or benefits are seeded.

Users read the lesson and answer a server-checked question. Three attempts per UTC day, ten-minute expiry, one reward per user/campaign, and the campaign budget are enforced in database transactions. Correct answers and operator payment fields are not in the user catalogue. This measures learning completion; it does not prove a unique human, social follow, wallet activity or an external product activation. Sponsored learning rewards participate in the existing direct referral incentive rules.

## Metrics

Latest 100 campaigns show unique starters, completions, tPRU issued/remaining, manually recorded payments and recorded payment per completion. These are not independently audited revenue or profitability. D7/D30 return means an observed PRUVO visit 7–8 or 30–31 days after completion. Only cohorts whose observation window ended enter the denominator. A dash indicates no mature cohort; visits are recorded on authenticated profile/catalogue reads, at most once per UTC day. Daily first-observation sampling is approximate. No device fingerprint or claim of bot-free users is provided.

## Rewards and fulfilment

Publish only real benefits with cost, finite stock, eligibility/expiry terms and delivery timeframe. Each offer allows one request per account, including cancelled requests. Reservation immediately reduces spendable tPRU. Lifetime earned leaderboard totals remain unchanged. Deliver the private code/instructions through the admin redemption form. User sees it under My redemptions. Cancellation releases tPRU and stock exactly once. Fulfilled/cancelled records cannot be reopened through this interface. Pause an offer to stop new requests without removing existing delivery obligations.

Spendable balance = immutable earned ledger total minus pending/fulfilled redemption costs. Reward requests, stock checks and deductions run atomically. No ledger row is rewritten or deleted. History retains earnings; redemption history and account export include spending. Never place seed phrases, keys, user identity documents or other unnecessary personal data in delivery instructions.

## Operations and limits

Server authentication, role checks, tenant filters, hashed codes, HttpOnly cookies, same-origin POST checks, login rate limits and an operations audit trail are implemented. Brand dashboards contain aggregate statistics, not users' legal names/emails/wallets. Admin fulfilment shows public usernames. Back up the database routinely and review campaign behaviour before expanding budgets. This is a pilot workflow: no automatic product-event verification, live checkout, automated partner fulfilment, proof-of-personhood or independent security audit is claimed.

PostgreSQL schema advances 10 → 11; SQLite 9 → 10. Migration adds marketplace tables and preserves existing accounts and balances. Older releases must not be deployed against this schema: their balance display does not account for redemption reservations. Roll back with a reviewed migration/release that preserves reservation semantics.
