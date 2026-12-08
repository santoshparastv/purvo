# PRUVO Admin Site

Canonical frontend source is in `public/`. The Mini App build copies these assets into its server bundle.

Admin uses the existing Bot backend, authentication and PostgreSQL database. It is served at `/admin` on the same Vercel project as the Mini App. This directory is not a separate deployment.

Run `npm run dev` from `../telegram-mini-app` for local development.
