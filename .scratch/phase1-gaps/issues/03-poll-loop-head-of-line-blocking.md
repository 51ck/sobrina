# T78 — Poll loop head-of-line blocking

Status: ready-for-agent

**Problem:** Introduced by T72, and it affects every chat at once.

Grammy's built-in `bot.start()` polls strictly sequentially — it awaits each update's handler before taking the next. Before T72 that was harmless: the message branch of `createTurnHandler` was a synchronous `logTurn` call. T72 put a model round-trip inside it, so **one member's message in one group now stalls update delivery for every chat the bot serves** for the duration of that turn — typically seconds, and up to `SESSION_TURN_TIMEOUT_MS` (60s) when a provider hangs.

The per-chat `SessionHub` mutex does not help here: it serialises turns *within* a chat, which is correct, but the blocking happens one layer above it, in the update loop shared by all chats.

**Done when:** A slow turn in one chat cannot delay updates in another. The standard fix is `@grammyjs/runner` with `sequentialize` keyed by chat id — concurrent update processing across chats, preserved ordering within a chat, which is exactly the guarantee `SessionHub` already assumes. Alternatively the turn runs detached from the update handler, but then failure isolation and the Session mutex both need re-checking, since `handleInboundEvent` currently relies on being awaited.

Whichever is chosen: ordering within a single chat must stay strict (a member's two messages cannot be processed out of order), and the existing `inbound.test.ts` T72 ordering test must still pass.

**Depends on:** T72

**Spec / arch links:** [spec/session.md](../../../spec/session.md) (turns serialized per chat), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Changing the Session mutex itself; per-chat rate limiting; queueing updates durably across restarts

**Tasks:**

- [ ] **T78.1** Concurrent update processing across chats, sequential within a chat
- [ ] **T78.2** Verify `handleInboundEvent`'s failure isolation and the `SessionHub` mutex still hold under the new concurrency
- [ ] **T78.3** Tests: a slow turn in chat A does not delay a turn in chat B; two messages in one chat still process in order
