# Live TON withdrawals

Production uses `EarnedTonWithdrawals` with the real Telegram account and PostgreSQL database. Local pilot configuration, sample users and fixed test amounts are not enabled by the production entrypoint.

Available nanoTON = recorded TON earnings minus paid and pending/approved withdrawals. All arithmetic uses integer nanoTON. tPRU points are not convertible by this feature. The current earning source credits the closed challenge's 1 TON reward once, only after qualification checks pass. Other earning sources must write verified, idempotent server-side earning events; there is no client credit endpoint.

Users can request any positive amount up to their available balance. Requests are reserved atomically; one pending/approved request per user is allowed. Admin rejection releases a pending reservation. Admin approval is one-shot and requires signing in the configured treasury wallet. An interrupted signature must be reconciled, never automatically resent.

New transfer comments are exactly `PRUVO APP`. Internal request IDs remain private application references. Before production approval, the latest recipient transaction logical time is saved. Confirmation requires a later matching sender, recipient, amount, comment and successful receipt. Transaction hashes cannot be consumed twice. Historical pilot comments remain readable.

Storage-fee-consumed or uncertain transfers stay reserved for manual review; they do not automatically become Paid or refunded. An approval must not be rejected after signing. The first production release keeps payouts manually signed by the administrator.

The treasury is the owner-provided public address configured in `api/index.js`. Private keys and recovery phrases are never held by the application.

Deployment verification: `/api/config` must return `tonWithdrawals: true`, `withdrawalPilot: false`, `sandbox: false`, wallet network `mainnet`. Unauthenticated reward/withdrawal/Admin calls must remain denied. Database initialization creates the earnings and withdrawal tables without changing existing user points or challenge dates.
