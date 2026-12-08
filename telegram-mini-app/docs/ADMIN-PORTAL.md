# PRUVO admin portal

Open `/admin` on the application domain. Sign in with the existing `PORTAL_ADMIN_KEY` configured on the server. This is an administrator secret, not the Telegram bot token. Brand invitation codes do not grant admin permissions.

## Publish a task

Open Tasks, then Publish a task. Enter the title, HTTPS project link, content, one question with three distinct answers, the correct answer, tPRU reward and total reward budget. Publishing makes it available in the Mini App under Tasks → Project tasks. A passing completion earns the reward once per user. Links alone are not proof of an external action.

Use the task status control to pause or resume a published task. Edit its reward and budget with Save task reward. The budget cannot be reduced below previously awarded rewards. Increasing a budget can make an exhausted task available again.

## Change earning rules

Open Earning settings to change:

- Daily claim reward.
- Day 7 and day 30 streak bonuses.
- One-time referral bonuses for each qualification tier.
- Direct-friend earning-share percentages.
- Rewards for the six existing tasks.

Click Save earning settings. Amounts must be positive whole numbers; referral values cannot decrease at higher tiers. Tier boundaries and referral qualification requirements stay unchanged. An outdated admin tab must refresh before it can overwrite newer settings.

Changes apply to future claims, qualifications and completions, including attempts already in progress. Existing ledger entries, balances and completed rewards are not recalculated. Previously qualified friends do not receive a second joining bonus. Future earning shares use the current rate.

The app loads rules on sign-in, refreshes active profiles approximately every 60–75 seconds and reloads project tasks when the user opens that page. Reopening the Mini App fetches the latest settings. No deployment is needed for these edits.

## Access and records

Admin access uses a separate HttpOnly session cookie, same-origin writes and login rate limits. Brand accounts cannot change earning settings or publish PRUVO tasks directly. Changing the server's admin key invalidates existing admin sessions.

The Audit section records publishing, reward changes and before/after earning rules. It identifies the shared admin role rather than individual administrators; separate staff identities are not implemented. Keep the access key limited to the project owner.

Spin odds, ad requirements, token conversion and arbitrary account balance adjustments are not editable through this release. Reward-redemption offers and fulfilment remain in the Rewards section.
