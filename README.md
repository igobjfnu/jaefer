# JAEFER - MAINPLUS SECURITY BOT

جعيفر مشروع بوت تيليگرام مستقل لحماية وإدارة الكروبات، ولا يغيّر مشروع Mainplus القديم.

## Current milestone

- Cloudflare Worker webhook entrypoint.
- Telegram webhook secret validation.
- Initial commands: /start, /help, /security.
- Initial D1 schema with per-group settings and moderation audit records.

This is a scaffold, not a production-ready moderation bot. Automatic moderation is deliberately disabled until permission checks, update deduplication, tests, and admin workflows are implemented.

## Planned systems

1. Security and privacy
2. Music
3. Interaction and activity
4. Entertainment
5. Games
6. Group management

## Setup

1. Install dependencies: `npm install`.
2. Create a D1 database named `jaefer-db`.
3. Replace the placeholder database ID in `wrangler.jsonc`.
4. Add secrets using `npx wrangler secret put BOT_TOKEN` and `npx wrangler secret put TELEGRAM_WEBHOOK_SECRET`.
5. Apply the migration: `npm run db:remote`.
6. Deploy: `npm run deploy`.
7. Set Telegram webhook to `https://YOUR-WORKER.workers.dev/telegram/webhook` with the same secret token.

Never commit real bot tokens or webhook secrets.
