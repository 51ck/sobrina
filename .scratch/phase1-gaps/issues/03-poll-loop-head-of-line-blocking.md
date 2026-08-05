# T78 — Poll loop head-of-line blocking

Status: resolved

**Problem:** Introduced by T72, and it affects every chat at once.

Grammy's built-in `bot.start()` polls strictly sequentially — it awaits each update's handler before taking the next. Before T72 that was harmless: the message branch of `createTurnHandler` was a synchronous `logTurn` call. T72 put a model round-trip inside it, so **one member's message in one group now stalls update delivery for every chat the bot serves** for the duration of that turn — typically seconds, and up to `SESSION_TURN_TIMEOUT_MS` (60s) when a provider hangs.

The per-chat `SessionHub` mutex does not help here: it serialises turns *within* a chat, which is correct, but the blocking happens one layer above it, in the update loop shared by all chats.

**Done when:** A slow turn in one chat cannot delay updates in another. The standard fix is `@grammyjs/runner` with `sequentialize` keyed by chat id — concurrent update processing across chats, preserved ordering within a chat, which is exactly the guarantee `SessionHub` already assumes. Alternatively the turn runs detached from the update handler, but then failure isolation and the Session mutex both need re-checking, since `handleInboundEvent` currently relies on being awaited.

Whichever is chosen: ordering within a single chat must stay strict (a member's two messages cannot be processed out of order), and the existing `inbound.test.ts` T72 ordering test must still pass.

**Depends on:** T72

**Spec / arch links:** [spec/session.md](../../../spec/session.md) (turns serialized per chat), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Changing the Session mutex itself; per-chat rate limiting; queueing updates durably across restarts

**Tasks:**

- [x] **T78.1** Concurrent update processing across chats, sequential within a chat
- [x] **T78.2** Verify `handleInboundEvent`'s failure isolation and the `SessionHub` mutex still hold under the new concurrency
- [x] **T78.3** Tests: a slow turn in chat A does not delay a turn in chat B; two messages in one chat still process in order

**Implementation note:** `@grammyjs/runner` with `sequentialize` keyed by chat id, registered as the first middleware — the alternative considered was detaching the turn from the update handler with no new dependency, rejected because it breaks `handleInboundEvent`'s awaited contract (its tests rely on it), turns errors into unhandled rejections, and leaves no way to await in-flight work at shutdown.

Sink concurrency is set explicitly to **25** rather than the runner's default of 500. With `sequentialize` keyed by chat that number is how many distinct chats may have a model round-trip in flight simultaneously, so it is a spend control as much as a throughput one — Phase 3 tunes it with the other caps.

Both properties are tested in `concurrency.test.ts` against an offline `Bot` (preset `botInfo`, updates fed through `bot.handleUpdate`, no network or model), and **both were falsified before being trusted**: keying `sequentialize` globally fails the cross-chat test and nothing else; removing it fails the ordering test and nothing else. Both are deadline-guarded so a regression fails red rather than hanging CI.

Shipped beyond the ticket: **graceful shutdown**, which `main.ts` never had. It only became urgent here — before concurrency a deploy dropped one in-flight turn, now it can drop 25 silently. The drain is bounded at 8s, deliberately under a supervisor's typical 10s SIGKILL, since a turn can legitimately hold for `SESSION_TURN_TIMEOUT_MS` (60s). Memory board **T66.9** (await pending memory writers on SIGTERM) extends this same raced block, and a comment in `main.ts` says so. The shutdown path itself has no test — `main()` needs a token, a network and a live model.

Turn failure isolation (T78.2) needed no change: `turn.ts`'s try/catch and T72's `bot.catch` both sit inside the per-update handler, which the runner invokes exactly as `bot.start()` did.
