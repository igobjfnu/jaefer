# JAEFER - MAINPLUS SECURITY BOT

## Project status

This repository is the separate JAEFER project. It does not modify the existing Mainplus publishing bot.

## Planned architecture

- Cloudflare Workers: Telegram webhook and request routing.
- Cloudflare D1: group configuration, module settings, and moderation audit records.
- Cloudflare Queues: background tasks.
- Cloudflare KV: non-sensitive cache/configuration data.
- Durable Objects: per-group coordination where needed.

## Planned modules

1. Security and privacy
2. Music
3. Interaction and activity
4. Entertainment
5. Games
6. Group management

## Security principles

- Verify Telegram webhook requests.
- Check permissions before every administrative action.
- Keep each group's settings isolated.
- Avoid permanently storing message contents.
- Keep bot tokens and webhook secrets in Cloudflare Secrets, never in Git.
- Add tests before enabling moderation actions in production.

## Important implementation note

The repository is an initial scaffold, not a production-ready moderation bot. Each module must be implemented and tested before it is advertised as operational.

Telegram Bot API alone does not provide voice-chat music playback. That feature requires a separate compatible audio runtime.
