# T72 — Free-text turn wiring

Status: resolved

**Problem:** Sobri does not answer speech. `createTurnHandler` maps a button callback to a Check-in verb and drops everything else into `logTurn` (`packages/telegram/src/turn.ts:58-62`), so no `message` turn ever reaches `runTurn`. The only live agent paths in production are `createReminderTurnRunner` / `createSummaryTurnRunner` on scheduler wakes (`packages/telegram/src/main.ts:88-95`). Telegram T37 closed with `T37.2` ticked and a note saying it *"is not wireable yet"* because agent T52's turn loop did not exist; T52 shipped afterwards and nothing connected them. Everything the memory board is for — conversational Check-ins, manners corrections, «помнишь, я говорил» — is unreachable until this lands.

**Done when:** A group text message runs a `message`-kind Session turn through `runTurn` in the chat's active Character voice, and the `TurnResult` is posted back to the chat (with its `askWithOptions` rendered when present, reusing the existing keyboard path). The button Check-in fast path stays exactly as it is — a tap still calls core verbs directly and never round-trips the model. No adapter heuristic classifies text into a status: intent resolution belongs to the agent and its core T24 tools, which T37 fixed as a rule and this ticket does not relax. Turn failures degrade to silence-or-apology, never to an invented ledger outcome, and never crash the poll loop. `MODEL_ID` is already required at boot, so there is no voiceless path to design for.

**Depends on:** telegram T32 (inbound → Session hub), telegram T37 (the handoff point), agent T52 (`runTurn`), agent T61 (per-chat Character instructions), core T24 (tool bindings)

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [spec/agent.md](../../../spec/agent.md), [spec/telegram-ux.md](../../../spec/telegram-ux.md), [CONTEXT.md](../../../CONTEXT.md) (askWithOptions — free text wins), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Memory of any kind; transcript buffering (T73); adapter NLU; DM handling; changing the button Check-in path

**Tasks:**

- [x] **T72.1** `createTurnHandler`: non-button updates build a `message` `SessionTurnEvent` (chatId, memberId, text) and call `runTurn`
- [x] **T72.2** Wire the production agent factory into the turn handler in `main.ts` — same `turnRunnerDeps` the scheduler runners already use
- [x] **T72.3** Post the `TurnResult`, rendering `askWithOptions` through the existing inline-keyboard sender
- [x] **T72.4** Failure isolation: a turn that throws logs and does not take down long polling; no status invented on failure
- [x] **T72.5** Keep the button fast path unchanged; keep `turn.test.ts`'s guarantee that free text never calls a Check-in verb from the adapter
- [x] **T72.6** Tests: a text message produces one `runTurn` call with the right kind and ids; a reply reaches the sender; a throwing turn is contained; button tap still bypasses the model

**Implementation note:** The naive wiring **deadlocks**. `handleInboundEvent` already runs `onTurn` inside `sessionHub.runTurn` (`inbound.ts:88`), and `SessionHub.runTurn` chains on `entry.queue` after setting it to its own completion — so core `runTurn` locking the same chat again means the outer call awaits the inner one while the inner waits for the outer. One hang per chat, on the first message. Core's `runTurn` was therefore split: `runTurnHeld` is the turn body with no lock, `runTurn` is the same thing wrapped in the hub, and `createMessageTurnRunner` (used by the inbound path) calls the held form. Its deps carry **no** `hub` — that absence is the type-level signal. `inbound.test.ts`'s T72 suite drives the real runner through `handleInboundEvent` and races a deadline so a regression fails red instead of hanging CI; the deadlock was reproduced against that guard to confirm it is not vacuous.

Three things the ticket did not anticipate, all found reviewing the diff:

- **Sobri would have answered every message.** The inbound handler wakes a turn on every group line, and nothing told the model that silence was allowed, so `postTurnResult`'s documented "blank text posts nothing" path was unreachable. Added `SILENCE_POLICY` to the conversational turn kinds only — never `reminder`/`deadline`, where a silent turn would drop the daily rhythm.
- **No error handler existed anywhere.** Grammy's default handler calls `bot.stop()`, so any throw out of the still-unguarded button branch would have killed long polling. `bot.catch` now logs and swallows.
- **A hung provider held the chat mutex forever.** `SESSION_TURN_TIMEOUT_MS` (60s) bounds the turn; on timeout the existing catch logs `telegram.turn_failed` and posts nothing — silence rather than a fabricated status.

Two further findings were filed rather than fixed here: **T78** (grammy polls sequentially, so a model call now stalls every chat — a live regression from this ticket) and **T79** (agent-built `askWithOptions` ids can collide with the Reminder's `sober`/`slip`, latent until agent T52.4 lands). `createMessageTurnRunner` also gained the `createAgent` test seam that `RunTurnDeps` already had, for the same T52.5 reason: without it the lock-free wiring could only be exercised against a live model.
