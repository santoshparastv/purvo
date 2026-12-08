# Streaks and team activity — 0.11.0

Daily claims remain 100 tPRU. Consecutive UTC claim dates build a 30-day cycle. Day 7 adds 1,000 tPRU; day 30 adds 5,000. The next claim starts another cycle. No extra weekly award is made on days 14, 21 or 28. Missing a UTC day resets the streak. The daily claim and milestone commit together, with unique earning-event keys. Repeated requests cannot issue a second award. Existing consecutive daily claims carry forward, but historical milestones are not paid retrospectively. Milestones count toward earned rankings and spendable balances, not Knowledge Score or referral shares.

New referral qualification requires completed onboarding and the specific `ton-basics-v1` learning task. Other tasks, sponsored campaigns, spins, claims and mere registration cannot qualify a new referral. Previously valid qualifications and credits remain unchanged. The mandatory task is labelled in Tasks and explained in Frens.

The first completed profile username is reserved as an immutable invitation alias. Existing completed accounts receive their current username during migration. Links use `https://t.me/pruvo_app_bot?startapp=ref_u_USERNAME`. Changing the profile username does not change the invitation alias, and another account cannot claim a reserved alias as a username. Existing opaque referral links and bot-start attribution remain supported. The deployed bot already has Main App configured; the link no longer switches between start and startapp based on a transient Telegram response.

Frens shows qualified counts, referral earnings, active/inactive counts and a paginated list of direct invitees. Activity means authenticated app use within the previous 24 hours. Pending accounts may be active but do not count as qualified. The inviter sees public usernames and qualification/activity categories, not legal names, contact fields, wallet addresses or precise activity timestamps. Unknown profiles display New member.

Pings are explicit user actions. The recipient must be the caller's direct invitee, inactive for 24 hours and subscribed to Telegram updates. One ping per recipient per 24 hours and ten per inviter per rolling 24 hours are enforced inside a transaction. Pings enter the existing notification outbox; queued is not a delivery guarantee. /stop and notification settings cancel pending delivery. No user messages were sent as part of development checks.

PostgreSQL schema 11 to 12 and SQLite 10 to 11 add reserved aliases, latest activity and ping cooldown records. Daily streaks derive from the existing immutable daily ledger, so no balance rewrite is needed. Backfill activity uses existing observed visits when available. Keep these records private. Account export includes the user's alias, latest activity and sent/received ping times.

Older app versions must not be used for username edits after migration because they do not respect reserved invitation aliases. Use a forward fix if deployment needs repair.
