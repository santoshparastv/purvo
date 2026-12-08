# TON wallet integration — operator setup

Version 0.5.0, 17 November 2026. This document is not served by the application.

## Current scope

TON Connect requests an ownership signature. The server verifies the wallet address against its StateInit, checks a known wallet code hash, extracts the public key and verifies the Ed25519 ton-proof signature. A fresh random challenge is bound to the authenticated session, expires after five minutes and is consumed atomically. Domain, timestamp and selected network are checked. An address can be linked to only one PRUVO account per network. Disconnect removes the link and pending challenges.

Balance and the last ten transactions are read from TON Center over HTTPS. Nano values are converted without floating-point rounding. Reads use an eight-second timeout, bounded responses and a short cache. Provider failures show unavailable data rather than a zero balance. API keys stay server-side.

Standard wallet code versions V1R1–R3, V2R1–R2, V3R1–R2, V4 and V5R1 are supported. Unknown or custom wallet code is rejected. Contract templates were extracted from the official @ton/ton 16.3.0 package; attribution is in TON-WALLET-CONTRACTS-LICENSE.txt. Runtime dependencies are @ton/core 0.63.1 and @tonconnect/ui 5.0.3. SDK analytics are disabled.

## Staging prerequisites

1. Install dependencies with `npm ci` and run checks/tests.
2. Configure Telegram authentication, an invitation allowlist and a separate staging database as described in README.md. Never expose guest sandbox sign-in publicly.
3. Serve the app at a publicly reachable HTTPS `APP_ORIGIN`, preserving the configured Host at the reverse proxy. `/tonconnect-manifest.json`, `/wallet-icon.png` and `/privacy` must be reachable without authentication. Do not use a localhost URL in a deployed manifest.
4. Set `TON_NETWORK=mainnet` (the only supported network). `TON_RPC_URL` is optional; it defaults to the mainnet TON Center JSON-RPC endpoint. A custom provider must serve mainnet. Set optional `TON_API_KEY` only in the server environment.
5. On a real device, complete onboarding, open Wallet and connect a supported TON mainnet wallet. Review the ownership request in that wallet. Confirm balance, history, disconnect/reconnect, rejected signatures, wrong-network handling and Telegram cookie behavior before wider release.
6. Existing links from another network are shown as disconnected. Users must reconnect a mainnet wallet; switching configuration never moves assets. This integration only reads balances/activity and verifies ownership.

The local HTTP preview deliberately leaves Connect disabled. No real wallet connection or external RPC account has been exercised in this build; cryptographic and RPC tests use generated test keys and fixtures.

## Not included

No backend seed phrases, custody, transaction submission, payouts, deposits, withdrawals, token minting, token conversion or reward smart contracts. PRUVO points remain a separate participation reward ledger. No KYC provider or invite-code cap has been added. Referral rewards use the separate points ledger; see REFERRAL-REWARDS.md. Any payout implementation needs its own funded accounting, authorization, signer isolation, reconciliation and review.

## Primary references

- https://docs.ton.org/applications/ton-connect/how-to/ton-proof
- https://docs.ton-connect.io/sdk/modules/_tonconnect_ui.html
- https://docs.ton.org/applications/ton-connect/get-started
- https://docs.ton.org/api/v2/rpc/get-transactions

Reviewed 17 November 2026. Synthetic tests and code checks are not an independent security audit.
