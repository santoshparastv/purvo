# PRUVO scale readiness

18 November 2026 · Release 0.12.0

## Current result

The app is not certified for 10,000 or 1,000,000 simultaneous users. This release reduces avoidable work; it does not establish a production capacity limit. No production stress traffic, paid infrastructure upgrades or real user notifications were generated for this work.

## Changes shipped

- Authentication checks read the account kind directly instead of constructing a complete profile before every protected API request. The profile endpoint now constructs its profile once, not twice.
- Team members are paginated in SQL, at most 30 rows per request. Summary counts are calculated in SQL rather than transferring the full team into application memory.
- Leaderboards return only the top 50 members plus the requesting user's rank. Exact rankings and totals remain intact. The database still computes the ranking; this is not a replacement for a leaderboard read model.
- Background profile polling runs every 60–75 seconds instead of 30, with a randomized interval and protection against overlapping polls. Hidden tabs still skip polling. Direct reward actions still refresh immediately.
- Added regression coverage for teams larger than one page and a user's rank outside the top 50, on SQLite and PostgreSQL-compatible fixtures.

## Evidence

- 140 tests passed, zero failed or skipped.
- Local-only API smoke: 100 accounts, 100 concurrent requests, 1,000 requests to authenticated /api/me, zero non-200 responses.
- Observed local run: p50 10 ms, p95 215 ms, p99 288 ms, elapsed 303 ms.
- These numbers are from an in-memory SQLite process on the development machine. They do not measure Vercel, production PostgreSQL, cold starts, internet latency, write contention, Telegram, wallets or ad providers.
- Repeat with `node scripts/load-local.js`. The script can only target its own loopback server.
- Read-only project inspection confirmed Fluid Compute is enabled and the default region is iad1. Paid account quotas, database compute/connection quotas, spend limits and contractual capacity have not been verified.

## What still limits scale

1. All compound PostgreSQL writes take the same advisory transaction lock. This preserves correctness for rewards, stock and referral accounting, but serializes writers. Replace it with reviewed row-level locking / narrow transaction locks, a documented lock order, and real multi-connection PostgreSQL concurrency tests. Removing the lock without redesign would risk duplicate rewards or overspending.
2. Profile values repeatedly aggregate ledger and referral data. Introduce transactional account summaries and idempotent ledger projection reconciliation before very large traffic.
3. Rankings still aggregate and rank all eligible accounts. Build an asynchronously maintained leaderboard with a freshness target and privacy-safe invalidation.
4. Every API request writes a database rate-limit counter. Expiry cleanup is per process. Move abuse protection to a shared edge/distributed service and schedule bounded cleanup.
5. Static assets currently route through the application function. Move the exact public allowlist to CDN delivery with the existing security headers and versioned cache rules. Never copy source, environment files or account data to public output.
6. Notification delivery is attempted in the request path. Move it to a bounded, retryable queue worker with Telegram rate limits and delivery monitoring.
7. The PostgreSQL connection pool allows three connections per function instance. Verify a transaction-pooling endpoint, total database connection budget, compute capacity and region placement before raising instance concurrency.
8. Team summary counts scan each owner's referrals; deep OFFSET pages and unindexed hot paths require production query plans and measured index changes.
9. Wallet RPC and ad availability are external dependencies and need their own timeouts, caching rules and capacity agreements.

## Capacity gates

Use a separate production-like staging database with synthetic accounts and no live Telegram delivery. Match production PostgreSQL, region and connection-pool topology.

- Run mixed authenticated reads and writes: app launch, profile, tasks, daily claim, spins, referrals and ranking. Seed realistic ledger history; an empty database is not representative.
- Start at 100 active users, then 1,000, then 10,000. Include a sudden launch spike, a 30-minute steady period, slow providers and retries.
- Proposed launch acceptance: p95 under 500 ms for internal reads, p99 under 1.5 seconds, less than 0.1% unexpected errors, bounded queue age, no duplicate rewards, and exact ledger/balance reconciliation. External wallet/ad latency needs separate targets.
- Record throughput, database lock wait, pool wait, CPU, memory, function throttling, query time and notification lag. Stop increasing load when any agreed threshold fails.
- One million connected users is different from one million simultaneous requests. At one request per minute, a million active users already imply about 16,667 requests/second, before task actions, launches and third-party calls.
- A million-user target requires a budgeted capacity plan, contracted provider limits, regional strategy, queues, cached read models and distributed load generation. A small local benchmark cannot validate it.

## Operations before a major campaign

Confirm expected peak active users, launch burst duration and actions per minute; choose the spending limit; verify database/Vercel quotas; configure latency/error/lock-wait alerts; stage the load test; and establish rollback and overload behavior. Do not announce either concurrency target as supported until it passes those gates.
