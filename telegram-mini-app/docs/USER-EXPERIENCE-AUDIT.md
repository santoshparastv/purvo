# PRUVO user-flow audit

18 November 2026 · Release 0.11.1

## Outcome

Code review, local app journeys and automated regression checks completed. 136 tests passed, with no failures or skipped tests. Syntax checks passed. This is a product and functional review, not an independent security certification or a claim that every device and provider has been tested.

## Findings fixed

| Finding | Change |
| --- | --- |
| tPRU history repeated below every page and in Profile | One entry point: Profile → tPRU activity |
| History showed earnings but omitted redeemed amounts and refunds | Latest 50 transactions include negative reservations and positive refunds, scoped to the account |
| Wallet shortcut repeated in Home and the header | Header remains the wallet entry point |
| Rewards store repeated in Home, Tasks and Profile | Removed Tasks shortcut; Home discovery and Profile redemptions remain |
| Bug Bounty repeated in Profile and every footer | Removed footer shortcut; Profile entry retained |
| IQ and Knowledge labels described the same score | Standardized visible labels to Knowledge |
| Referral qualification wording appeared to instruct the inviter | Clearly says the invited friend must complete their profile and mandatory TON task |
| Delayed rewards requests could overwrite a newer view or expose old delivery instructions after account changes | Request sequencing, account checks and clear-on-sign-out added |
| Sponsored-task error could replace a newer successful response | Stale failures ignored |
| In-flight API responses could outlive sign-out | Session generation checked before accepting responses |
| Redemption label combined reserved/spent | Pending = reserved; fulfilled = spent; cancelled = returned |
| Connection warning could remain after successful polling | Cleared after successful profile refresh |
| Empty reward catalogue implied an upcoming reward was guaranteed | Neutral availability message |

Balances in Home and Profile are contextual summaries, not duplicate history pages. Wallet blockchain activity and reward delivery status remain separate from tPRU transactions because they serve different purposes.

## Verification

- Full HTML and app controllers boot against the local API; a new user sees onboarding before access.
- Main pages navigate with exactly one page visible: Home, Tasks, Spin, Frens, Ranks, Profile, Settings, Sponsored tasks, Rewards and Bug Bounty.
- Daily claim updates the visible balance, history opens with saved transactions, and sign-out hides account content and clears redemption details.
- All navigation destinations exist; no duplicate HTML IDs.
- Out-of-order rewards responses, stale failures and account switches cannot restore old private delivery instructions.
- SQLite and PostgreSQL history tests verify reservations, one refund per cancellation, account isolation and correct net amounts.
- Existing coverage passes for username uniqueness, profile/settings, task answers and attempts, streak milestones and resets, mandatory referral qualification, fixed invite aliases, team ping limits, daily spin caps, ad cancellation/completion handling, wallet controller recovery, privacy, bot flows, portal roles, campaign limits and redemption stock/balance concurrency.

## Remaining live checks and limitations

1. Physical iPhone/Android Telegram testing is still required for keyboard behavior, safe-area spacing, viewport changes and native sharing. JSDOM does not render or measure layout.
2. Live AdsGram fill and advertiser completion behavior were not exercised. The current completion endpoint accepts an authenticated SDK report; it is not a cryptographically signed provider receipt. Server quotas and session rules do not remove this fraud risk. Provider-side verification needs separate integration work.
3. Actual TON wallet ownership approval, live balances under provider outages and native wallet return flows need a real wallet session. No real wallet was signed or funded during this audit.
4. Team ping behavior was tested using test infrastructure. No real users were messaged during the audit; delivery still depends on Telegram permissions and user subscription status.
5. An empty sponsored-task or rewards catalogue is a valid state. Admins must publish approved campaigns and stock real offers; fulfilment is manual.
6. The Terms document remains an operator-review draft until real operator/contact details are finalized. tPRU remains an internal participation balance, not a deployed token or guaranteed cash payout.

Monetag fallback remains on hold as requested. No referral rates, streak rewards, daily limits or earned leaderboard rules changed in this release.
