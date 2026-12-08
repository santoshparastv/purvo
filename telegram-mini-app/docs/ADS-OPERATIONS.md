# Spin advertisements — operator notes

Version 0.5.0 · 17 November 2026. Private project documentation; not served by the app.

Each onboarded account has five spin slots per UTC calendar day (reset 00:00 UTC / 05:30 IST). Slot 1 is free. Slots 2–5 each require a separate completed 30-second advertisement. No fee, token payment or cash prize is involved. Existing single-spin claims migrate into slot 1 without awarding points again.

## Current creative

The bundled `/ads/pruvo-promo.mp4` is PRUVO's own promotional advertisement. It is not an impression purchased through an ad network and earns no advertising revenue. No provider account, campaign or SDK has been configured. The 31-second creative gives playback reporting one second of margin; the required credited viewing time is 30 seconds. Playback stops when completion is confirmed.

`scripts/build-promo.py` rebuilds the creative using Pillow and ffmpeg. Those are optional build dependencies; production serves the existing MP4. Change the source copy and review the rendered creative before replacing it. MP4 byte ranges are supported for browser playback.

## Enforcement and limits

The server creates a random, ten-minute ad session bound to the authenticated session, account, current day and next spin slot. Playback reports have increasing sequence numbers and positions. Credited time requires continuous plausible playback and at least 30 seconds of server elapsed time. Pausing, hiding the page or closing the dialog stops playback; closing does not consume a spin. An incomplete watch starts over when reopened. A completed unused ad can be redeemed within its expiry on the same session and day. Each claim and ad consumption commit in the same database transaction; concurrent retries return the saved reward.

Browser playback reports are not proof of human attention. A modified client can emulate reports over real elapsed time. This is not fraud-proof ad verification. Planned token conversion makes independently verified ad completion and anti-abuse controls important before any conversion eligibility snapshot. A paid provider integration needs a real publisher placement and provider-approved completion verification, with signed, replay-protected server callbacks where supported. Do not replace the video with a timer and claim a paid impression.

## Verification

Automated tests cover all five slots, no sixth claim, separate advertisements, reused completions, wrong users and sessions, skipped/accelerated positions, duplicate progress reports, pause accounting, expiry, UTC reset, legacy claims and concurrent rewards. Full browser video completion still needs a manual check on the target device; automated Chrome could not launch in this environment. Check Play, Pause, resume, Back, page visibility, expired sessions and actual playback before public release.
