# Sobri

Telegram group sobriety companion — agentic core, conversational Check-ins, Reminder + Deadline rhythm.

**Status:** Bun workspace monorepo scaffold (`@sobri/core`, `@sobri/telegram`). Architecture and tickets: [`tech/`](tech/).

**Local gate:** `bun run lint` (oxlint on `packages`) and `bun run typecheck` (`tsc --noEmit` across workspace packages).

**Boot (foundation):** copy `.env.example` → `.env`, set `DATABASE_PATH` to a local SQLite path, then `bun run boot` (config → open DB → migrate → exit 0). Missing `DATABASE_PATH` fails with an actionable error.

**Bot (telegram, group MVP):** set `TELEGRAM_BOT_TOKEN` in `.env` (token from @BotFather), then `bun run bot` (long polling). Add the bot to a group with **Privacy Mode off** in @BotFather's bot settings — Privacy Mode on would hide most group messages from the bot, and Sobri needs to read Checklist / Check-in chatter as designed. The bot also needs permission to post and edit messages in the group. Outbound messages are sent with `parse_mode` locked to **HTML** (`packages/telegram/src/outbound.ts`); a send/edit that fails retries once as plain text.

## Docs

| Path | Role |
|------|------|
| [`CONTEXT.md`](CONTEXT.md) | Ubiquitous language |
| [`spec/`](spec/) | Product idea (implementation-free) |
| [`tech/`](tech/) | Architecture + ticket boards |
| [`docs/adr/`](docs/adr/) | Decisions |

## Related

- [sushkobot](https://github.com/) — V1 reference experience (separate repo)
- prophet — core/adapter + DOX patterns

## Name

Product and agent person: **Sobri**.
