# PRUVO referral rewards — 0.11.0

Released 18 November 2026. tPRU rewards record participation and are intended for planned PRUVO token conversion, subject to published eligibility, rate and timing.

## Qualification and one-time bonus

An invite attaches once, at a new Telegram account's first registration. A signed Telegram start parameter or a bot /start referral intent supplies the inviter; user-supplied IDs are never accepted by a rewards endpoint. Existing users cannot change inviters. One friend qualifies once after completing onboarding and passing the mandatory Your first steps in TON task. Invitations and pending friends alone earn nothing.

| Qualification order | Bonus per friend |
| --- | ---: |
| 1 | 200 |
| 2 | 300 |
| 3 | 500 |
| 4 | 700 |
| 5–10 | 1,000 |
| 11–20 | 1,500 |
| 21+ | 2,000 |

Order means the order friends qualify, not join. Existing 250-point bonuses are retained without adjustment and count towards future qualification order and tiers. There is no KYC requirement or ten-invite cap.

## Direct earning shares

| Qualified friends | Share of eligible new points |
| --- | ---: |
| 1–5 | 1% |
| 6–10 | 2% |
| 11–20 | 5% |
| 21+ | 10% |

At zero qualified friends the app previews 1%, but nothing is paid. Exactly 5 remains 1%; 6 starts 2%; exactly 10 remains 2%; 11 starts 5%; exactly 20 remains 5%; 21 starts 10%.

The current tier applies when a qualified direct friend's task, daily claim or spin reward is inserted. The first qualifying task is included at the tier reached by that qualification. Earlier earnings are not recalculated. Welcome tPRU, streak bonuses, referral bonuses, referral shares and unrelated grants do not generate a share. Friends retain all their points. No second-level commission exists.

Integer hundredths accumulate across eligible friend rewards. Four 25-point spins at 1% produce one point in total. Each source ledger event is processed once. The originating reward, qualification, bonus, commission record and fractional carry commit in one transaction or all roll back. Qualifying is not proof of personhood; Telegram multi-account abuse remains possible and this does not claim bot-free users.

## Display and ranking

Frens displays qualified/pending counts, actual credited bonuses and shares, next bonus, current tier, next threshold and fractional progress. Points ranking is the default in the app; earned referral bonuses and shares count, welcome points do not. Knowledge ranking remains available. Participation is opt-in and private account fields are excluded.

## Migration and validation

PostgreSQL schema 8 to 9 and SQLite schema 7 to 8 create qualification, commission and fractional-carry tables. Legacy qualification entries are backfilled from immutable referral ledger events without changing balances. Tests cover boundary counts through 21, repeats, no cascading shares, fractional accumulation, rollback, legacy migration and concurrent PostgreSQL instances. Username checks are advisory; final account saves atomically enforce uniqueness.
