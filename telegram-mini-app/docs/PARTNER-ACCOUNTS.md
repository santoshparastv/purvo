# Partner accounts

Brands can create an email/password account at `/brands`, save a private recovery key, and complete their project profile before submitting campaigns. Each account owns one project workspace and can submit multiple campaigns. Project details can be edited from the Project tab.

Passwords use salted scrypt hashes. Recovery keys are random, stored as hashes, displayed once and rotated on recovery. Recovery revokes existing brand sessions. Email ownership is not verified and email-based reset is not enabled. Account holders must retain their recovery key.

Sessions use a separate HttpOnly, SameSite=Strict portal cookie. Public authentication routes enforce origin and IP/email rate limits. Campaign ownership and administrator authorization remain server enforced. New campaigns always enter review; self signup does not allow publishing tasks or editing participant rewards.

Existing invited brands and administrator access remain compatible. Existing Telegram sessions, participant rewards and campaign approval rules are unchanged. Additive migration: SQLite 13 / PostgreSQL 14 creates partner_accounts and partner_projects without rewriting participant data.

Validation: full pre-release regression suite plus partner account, recovery, ownership, onboarding UI and HTTP authorization tests.
