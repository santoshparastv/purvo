# PRUVO Bug Bounty — operator guide

Version 0.4.0 · 17 November 2026. Private project document; not served by the app.

## Program behavior

The app accepts security reports from signed-in accounts, including incomplete profiles so onboarding problems can be reported. Reports are associated with the authenticated account; clients cannot supply another owner or a review status. Titles, area, suggested severity, reproduction steps and impact are required. No attachments or external fetching are implemented. Text is rendered escaped. Never open researcher-supplied links or run reproduction scripts without review in an isolated test environment.

Reports receive a PRB reference and Received status. A request key deduplicates retries, including simultaneous submissions. Five new submissions per account per UTC day are allowed. The user sees their latest 50 reports and their reporter-visible updates. Reports and updates are not public, and exports contain only the account's own reports. Reporter suggestions do not establish final severity.

Scope is PRUVO account access, private data, tasks/rewards and wallet-linking issues. The in-app guidance limits testing to owned accounts/test data and excludes third-party services, disruptive testing, accessing others' private information, spam and moving funds. It is not a legal safe-harbor agreement. No monetary budget, points reward, payment promise, response SLA or bounty allocation has been invented.

## Triage workflow

Run from the project folder with access to the intended database. For staging, set DATABASE_PATH explicitly. The CLI refuses a missing database. Keep database files and backups private.

```sh
npm run bounty -- list
npm run bounty -- show PRB_REFERENCE
npm run bounty -- review PRB_REFERENCE reviewing response.txt
```

`response.txt` must contain a 5–2,000 character message safe to show to the reporter. Supported statuses: received, reviewing, needs-info, resolved, duplicate, not-eligible. The CLI prints a confirmation; the reporter sees the new status on refresh. It does not issue rewards. There is no web admin route and no automatic outbound notification.

1. Check whether a report is in scope, reproducible and a duplicate.
2. Reproduce only with controlled test accounts and data.
3. Send a reporter-visible status update via the CLI. For needs-info, ask for a new report referencing the existing PRB ID; in-thread replies are not implemented.
4. Fix and verify the issue, then mark resolved with a concise explanation.
5. Before announcing paid bounties, set a funded budget, eligibility and severity schedule, review ownership, support contact, disclosure process and payment authorization separately.

Registration badges are unrelated to report submissions. Reporting a bug does not unlock Early Support, Early Explorer or extra referral access.
