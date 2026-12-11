# Admin reports

Open Admin → Reports & exports. All boundaries are UTC. Choose up to 90 dates, or Today / 7 / 30 / 90 days.

## Views

- **Task performance:** check-ins, spins, each Social Task, each Partner campaign, current TON Challenge enrollment and partner verification. Select a task to see its daily series and paginated participant list; select a member to open their existing activity record.
- **Audience & retention:** app-visit DAU/WAU/MAU, daily new/returning visitors, current account totals and mature signup-cohort retention.
- **Rewards & ads:** ledger issuance by source, spin usage and server-created ad reward sessions. TON payment statuses remain in TON withdrawals.
- **Referral growth:** period qualification counts, referrers, bonuses and top referrers. Individual teams remain under Users & activity.

Overview is a summary; Delivery & health, Broadcasts, Reminders, TON withdrawals and Admin audit remain operational views. The duplicate Spins & tasks / Referral growth sidebar reports and retired-task attempt table are removed from reporting navigation.

## Metric definitions

Task DAU is distinct Telegram users completing that task on the selected end date. Task WAU and MAU use the trailing 7 and 30 UTC dates ending on that date, regardless of the selected range start. App DAU/WAU/MAU use recorded app visits instead. Today's figures are partial as of the report timestamp.

Period unique users are deduplicated across the selected range and across tasks in the overall summary. Do not sum task rows or daily unique-user counts to get overall users. Completions count successful recorded events; five spin rewards count as five completions, but one daily unique player.

Sources: check-in/spin/social ledger awards; Partner attempts and completions; Challenge enrollment/submission/review records. Campaign ledger awards are not counted again when their completion record is included. Sandbox users are excluded. Stable task IDs keep distinct campaigns separate even if titles match. Names and active states reflect the current catalog.

Social start counts are first-ever recorded opens, not repeated clicks. Social reward claims are user-confirmed, not external-platform verification. Challenge resubmissions retain the latest code/submission timestamp; full historical attempts cannot be reconstructed. Unsupported start metrics show a dash. These event-date start/completion counts are not a same-cohort conversion rate.

## Exports and access

CSV exports reflect the current report and filters, with definitions. Task summary and daily series include the selected range. Participant exports include the **current page only**, explicitly labelled with page/total; use Previous/Next for other pages. Each page has at most 50 people. Admin authentication is required for reports and participant data; brand and Mini App sessions cannot access them.

`GET /api/portal/analytics-tasks?from=YYYY-MM-DD&to=YYYY-MM-DD&task=<id>&participants=completed&page=1`

`task` is optional; `participants` accepts `completed` or `started`. The task report is generated fresh. Audience/reward/referral analytics can be cached for up to 60 seconds.

## Noise reduction

Successful GET polling of `/api/me`, `/api/social-tasks`, `/api/ton-reward`, `/api/wallet`, `/api/wallet/balance` and `/api/wallet/activity` no longer adds request-history rows. Explicit write actions and failures remain recorded. Persisted claims, rewards, visits, payment records and Admin audit records are not removed by this change. Existing request-history retention remains 90 days.
