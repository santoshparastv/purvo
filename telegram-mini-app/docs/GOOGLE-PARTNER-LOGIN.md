# Google sign-in for PRUVO partners

Google sign-in applies to brand workspaces at `/brands`, not Telegram participant authentication. The separate marketing website continues linking to the partner workspace.

## Google Cloud setup

1. Create a PRUVO project in Google Cloud Console and open Google Auth Platform.
2. Configure Branding: PRUVO, your support email and developer contact email. Use https://pruvo.simulationsai.xyz as the website. Use an accurate public privacy policy for the partner account service; the marketing site's preview-only privacy notice does not describe partner accounts.
3. Select External audience. During testing, add the Google email addresses that may sign in. Publish the consent configuration when ready for public access and complete any verification requested by Google.
4. Create an OAuth client with application type Web application.
5. Add this exact authorized redirect URI:

   https://pruvo-alpha.vercel.app/api/portal/google/callback

This is a server redirect flow. Authorized JavaScript origins are not required for this implementation. The callback belongs to the existing partner backend, not the static website project. Do not change APP_ORIGIN, Telegram URLs or the webhook.

## Server configuration

In the existing PRUVO backend Vercel project, set the Production environment variables GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the issued credentials. Redeploy the backend to load them. Never put the secret in the static website repository, browser code or chat.

The Google button is hidden until both variables are set. `/api/portal/google/config` returns only an enabled flag. No credentials are returned to the browser.

## Account behavior

New Google users get a private brand workspace and proceed to project onboarding. Repeat sign-in uses Google's stable subject identifier, not email matching. Google-only accounts have no usable password or recovery key; access recovery uses their Google account.

Existing password users must first sign in, open Project → Account sign-in → Connect Google, then select the matching Google email. Accounts are never automatically merged based on an email match. Campaign publication remains subject to administrator review.

## Security and validation

Authorization code exchange occurs on the server with PKCE. Single-use state is bound to an HttpOnly browser cookie and expires after ten minutes. Callback requests may return cross-site only to the exact callback route. Other API origin protections remain unchanged. Google tokens are used transiently to obtain verified profile information from Google's HTTPS userinfo endpoint and are not saved.

Provider credentials, authorization codes and access tokens are not logged. Account linking checks a still-valid brand session. Disabled brands cannot sign in. All 152 regression tests pass, including SQLite/PostgreSQL account linking, replay, expiry, cancellation and callback routing checks. Real Google consent and public sign-in still require configured credentials and an end-to-end verification after activation.
