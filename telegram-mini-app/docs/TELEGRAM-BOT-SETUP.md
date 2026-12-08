# PRUVO Telegram experience — 0.9.0

## Configured and implemented

- Name: PRUVO. About text, description and default command list were saved and read back from Telegram.
- Commands: /start (welcome and referral updates), /open (launch), /privacy (policy inside the Mini App), /stop (pause automatic updates). /help is also supported. Ordinary text, group messages and unknown commands are ignored and not stored.
- Bot profile picture: full PRUVO wordmark. A 640×360 description picture is supplied in `PRUVO-Documents/brand-assets/PRUVO-description-640x360.jpg`.
- Privacy links in onboarding, help and the footer open an in-app modal. Back preserves the form and current step. The public policy remains readable without an account, with a Read inside Telegram link.
- Invite friends prepares a Telegram share message containing a launch button and the signed-in user's own referral code. The user selects the recipient in Telegram; PRUVO never sends unsolicited invitations. Older clients use Telegram link sharing. No hosting domain appears in invite copy or links.
- Main Mini App capability is checked when generating an invite and cached for one minute. While disabled, the invite uses `?start=ref_…`: the bot records the first valid invitation for that Telegram identity, and the next verified Mini App login applies it automatically. Once enabled, new links use `?startapp=ref_…` directly. Existing accounts cannot switch referrers. Pending invitations expire after seven days.
- Progressive referral bonuses and 1%/2%/5%/10% direct earning shares are live in 0.8.0; see REFERRAL-REWARDS.md. Existing 250-point awards are preserved. No KYC, code cap, extra spins or token rewards are added.
- /start enables automatic referral messages. A friend joining and a reward being credited generate separate messages with Open PRUVO buttons. Only public usernames may appear; legal names and contact details do not. /stop and Settings → Telegram updates pause them.
- The durable outbox handles duplicate claims, retry leases, rate limits and blocked bots. Delivery is attempted during Telegram sign-in, completed learning tasks and webhook processing. Retries require subsequent activity; no background scheduler is configured. At most five attempts are made, with seven-day cleanup. An ambiguous network timeout can still cause a duplicate notification because Telegram sendMessage has no idempotency key. Reward credits themselves remain once-only.
- PostgreSQL schema 7 upgrades additively to 8; SQLite to 7. 87 tests pass, including PostgreSQL migrations/concurrency and a DOM test of privacy during onboarding. Native Telegram sharing still needs an actual-device check.

## Owner-only Telegram settings still required

The Bot API token can update Name, About, Description, Commands and Botpic. The remaining settings below are managed in the bot owner's BotFather interface; this workspace does not have that owner's Telegram session.

1. **Main Mini App:** BotFather → /mybots → pruvo_app_bot → Bot Settings → Configure Mini App → Enable Mini App. Enter the deployed application origin. This enables the profile Launch App button and direct `startapp` links.
2. **Topics mode:** Disable topics in the bot's settings to remove the New Thread experience. `getMe` currently reports both topics and user-created topics enabled. A standard bot can ignore ordinary messages, but cannot hide Telegram's message composer through the Bot API.
3. **Description picture:** Edit Bot → Edit Description Picture; upload the supplied 640×360 JPG. This is separate from Botpic and the Mini App loading icon.
4. **Privacy Policy field:** Use Edit Privacy Policy in BotFather to register the public policy URL on the final branded domain. The /privacy command already opens the policy inside PRUVO. BotFather's group Privacy Mode is a different setting.

## Branded domain

Only `pruvo-alpha.vercel.app` is currently attached to the project. A verified owner-controlled custom domain is required to remove that hostname from browser views, Telegram URL confirmations and the privacy URL. Hiding link labels alone cannot do this. No domain was purchased or added without ownership information.

After the owner supplies a domain and DNS access: attach and verify it on the current hosting project, update production APP_ORIGIN, redeploy, update the menu/webhook and BotFather Main Mini App URL, then update the registered policy URL. Recheck host/origin validation and the TON Connect manifest. Do not replace the active origin before DNS and HTTPS work.

References: https://core.telegram.org/bots/features ; https://core.telegram.org/bots/webapps ; https://core.telegram.org/bots/api#savepreparedinlinemessage

## Modal, playback and wallet fixes (0.7.1)

All shared dialogs now have a dedicated Back/Close toolbar and an independently scrolling content area. Back buttons no longer float over headings. The privacy dialog also uses separate controls and content. The ad starts muted inline playback from the original Watch action and continues to the spin after server confirmation; an extra play action is only required if the device blocks autoplay. Existing daily spin and 30-second rules remain enforced.

Wallet balances have their own endpoint, cache and concurrent-request coalescing. Transaction history failure no longer hides a valid balance. Errors replace loading text in the balance card and retain Refresh. If an optional provider API key is rejected with HTTP 401, public reads retry without that key; no wallet credentials are requested. The locally configured TON API key was rejected in a live provider check, while the same public address was readable without it.

Real ad-network activation is pending an approved publisher Reward Block ID; see ADS-SETUP.md. The current video remains a PRUVO house promotion, not a paid network ad.

Live provider verification succeeded for the wallet address supplied in the screenshot, using the public fallback after the optional key was rejected. Wallet reads now allow up to ten seconds per provider attempt; the UI has a bounded 25-second wallet-request timeout. Balance and history are separate requests. Native device playback and the Telegram share dialog still need user-device verification.

## Bot command menu (0.8.0)

Only `/open` is listed, alongside the native Open PRUVO menu button. `/start`, `/privacy`, `/stop` and `/help` continue to work without being listed. Ordinary chat is ignored and not stored. The bot token cannot remove Telegram’s message composer or turn off private topic mode. In the owner’s BotFather Mini App, select PRUVO and disable Topics/Threaded Mode. “Disallow users to create new threads” can prevent new user-created topics but does not remove the message composer. Existing messages are not deleted.

## AdsGram integration (0.9.0)

Bot welcome/description now say “complete a rewarded ad” because network ad duration is variable. Five daily spins and one free spin remain. See ADS-SETUP.md for activation status and verification limitations.
