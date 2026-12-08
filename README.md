# PRUVO Bot and Admin

- `telegram-mini-app/`: Telegram Bot, Mini App, shared API and tests.
- `admin-site/`: Admin frontend bundled into the same deployment.

Both run in the existing Vercel `pruvo` project. Website code is maintained separately.

## Development

Run `npm ci` and `npm run dev` from `telegram-mini-app/`. Run `npm test` for isolated tests.

## Deployment

Root Directory: `telegram-mini-app`. Include files outside Root Directory: enabled.
Build: `npm run build:vercel`. Output: `vercel-public`. Production branch: `main`.
The build copies Admin source into the server bundle.
Keep the existing production environment variables and PostgreSQL connection unchanged. Do not reset, seed or import local data into production.
