# T72 — Free-text turn wiring

Status: ready-for-agent

**Problem:** Sobri does not answer speech. `createTurnHandler` maps a button callback to a Check-in verb and drops everything else into `logTurn` (`packages/telegram/src/turn.ts:58-62`), so no `message` turn ever reaches `runTurn`. The only live agent paths in production are `createReminderTurnRunner` / `createSummaryTurnRunner` on scheduler wakes (`packages/telegram/src/main.ts:88-95`). Telegram T37 closed with `T37.2` ticked and a note saying it *"is not wireable yet"* because agent T52's turn loop did not exist; T52 shipped afterwards and nothing connected them. Everything the memory board is for — conversational Check-ins, manners corrections, «помнишь, я говорил» — is unreachable until this lands.

**Done when:** A group text message runs a `message`-kind Session turn through `runTurn` in the chat's active Character voice, and the `TurnResult` is posted back to the chat (with its `askWithOptions` rendered when present, reusing the existing keyboard path). The button Check-in fast path stays exactly as it is — a tap still calls core verbs directly and never round-trips the model. No adapter heuristic classifies text into a status: intent resolution belongs to the agent and its core T24 tools, which T37 fixed as a rule and this ticket does not relax. Turn failures degrade to silence-or-apology, never to an invented ledger outcome, and never crash the poll loop. `MODEL_ID` is already required at boot, so there is no voiceless path to design for.

**Depends on:** telegram T32 (inbound → Session hub), telegram T37 (the handoff point), agent T52 (`runTurn`), agent T61 (per-chat Character instructions), core T24 (tool bindings)

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [spec/agent.md](../../../spec/agent.md), [spec/telegram-ux.md](../../../spec/telegram-ux.md), [CONTEXT.md](../../../CONTEXT.md) (askWithOptions — free text wins), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Memory of any kind; transcript buffering (T73); adapter NLU; DM handling; changing the button Check-in path

**Tasks:**

- [ ] **T72.1** `createTurnHandler`: non-button updates build a `message` `SessionTurnEvent` (chatId, memberId, text) and call `runTurn`
- [ ] **T72.2** Wire the production agent factory into the turn handler in `main.ts` — same `turnRunnerDeps` the scheduler runners already use
- [ ] **T72.3** Post the `TurnResult`, rendering `askWithOptions` through the existing inline-keyboard sender
- [ ] **T72.4** Failure isolation: a turn that throws logs and does not take down long polling; no status invented on failure
- [ ] **T72.5** Keep the button fast path unchanged; keep `turn.test.ts`'s guarantee that free text never calls a Check-in verb from the adapter
- [ ] **T72.6** Tests: a text message produces one `runTurn` call with the right kind and ids; a reply reaches the sender; a throwing turn is contained; button tap still bypasses the model
