# PRUVO rewarded ads — 0.9.0

Reward block supplied by the owner: **60351**, Mini App platform PRUVO. The owner's screenshot showed **Created**, not Active. Approval, live fill, impressions and earnings cannot be verified without the publisher dashboard or a real device ad session.

## Configuration and behavior

Set `ADSGRAM_BLOCK_ID=60351` on the production deployment. A numeric Reward ID is required; Interstitial and Task IDs are rejected. Leaving this setting empty retains the 30-second PRUVO house promotion. Do not enable SDK debug mode in production.

First daily spin remains free. Each of the next four needs a separate AdsGram rewarded completion. The SDK loads only after the user chooses Watch ad, through the official `https://sad.adsgram.ai/js/sad.min.js` script. The PRUVO native dialog closes before the SDK overlay renders, avoiding an invisible ad beneath the dialog's top layer. Skip, no-fill, SDK failure, cancellation and timeout do not unlock or consume a spin. An interrupted completion save can be retried without another ad view. Back and late callbacks are handled. Server claims remain idempotent and tied to the signed-in account, session, UTC day and slot; an ad session expires after ten minutes.

AdsGram controls the creative and completion duration. Public text now says “complete an ad”, not a guaranteed 30 seconds. No artificial countdown or fake ad completion is introduced. Paid ads are never silently replaced with house promotions while the block is configured.

## Owner action

In AdsGram, open the Mini App platform/block and use **Start** to submit it for moderation (as described in the current publisher documentation). Confirm the resulting status. If the dashboard displays only Created, this does not prove ads are active. Use a date range including today when checking impressions and revenue. No fixed earnings are promised.

The optional Reward URL remains blank. No public reward callback route is deployed, and no dummy URL should be entered. The integration currently uses the SDK's `onReward` event and successful rewarded `show()` result before posting an authenticated completion report to PRUVO.

## Security limitation — operator only

A client SDK report can be forged by a modified browser; it is not a signed provider receipt. Backend ownership, single-use slots, expiry, rate limits and daily caps prevent duplicate or cross-account claims, but cannot prove an ad impression occurred. This integration is for the existing non-cash points alpha only. Do not use it as proof for cash, tokens, payouts or advertiser billing. An independently authenticated callback with a unique provider event identifier is needed for stronger verification. The published optional callback documents a Telegram user ID but does not document such a signed unique event receipt; do not invent one or label client reports server-verified.

SDK/device and IP data processing is disclosed in the public privacy policy. PRUVO does not explicitly pass entered private profile fields or wallet keys to the SDK. No third-party code is served from a fabricated vendor URL. CSP permits the official SDK and AdsGram media/frame subdomains without enabling arbitrary scripts or eval.

## Deployment and fallback

PostgreSQL schema 10 / SQLite schema 9 add `rewarded_ads` without changing existing balances, spin history or referral rewards. To return to house promotions, clear `ADSGRAM_BLOCK_ID` and redeploy this version. Do not roll back to an old app binary that rejects the new schema version.

Official references:
- https://docs.adsgram.ai/publisher/get-block-id
- https://docs.adsgram.ai/publisher/reward-interstitial-integration
- https://docs.adsgram.ai/publisher/api-reference
- https://docs.adsgram.ai/advertiser/banner-types
