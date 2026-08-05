# T52 — Session turn loop + core T24 tools

Status: resolved

**Problem:** Each Session turn must run the agent with durable tools under per-chat serialization.

**Done when:** **`runTurn` lives in `@sobri/core` Session path** (serialized by core T20): attaches core T24 tools, runs Mastra generate, returns outbound text/askWithOptions turn results; overlapping turns blocked by core T20 mutex; no invented statuses outside tool results. **Telegram only feeds events and sends turn results** — **no Mastra/generate import in `@sobri/telegram`**.

**Depends on:** T50 ([01-mastra-agent-bootstrap.md](01-mastra-agent-bootstrap.md)), T51 ([02-character-and-authority-prompts.md](02-character-and-authority-prompts.md)), core T20, core T24 ([../core/issues/11-session-hub.md](../../core/issues/11-session-hub.md), [../core/issues/15-mastra-tool-bindings.md](../../core/issues/15-mastra-tool-bindings.md))

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [ADR 0004](../../../docs/adr/0004-agentic-session-vs-day.md), [architecture.md](../../../tech/architecture.md) (Session hub; durable verbs vs agent; Mastra placement)

**Out of scope:** Grammy send (telegram board); Mastra/generate inside `@sobri/telegram`; reimplementing Grace Token math; Profile/Diary tools

**Tasks:**

- [x] **T52.1** Register core T24 tool list on agent for Session turns
- [x] **T52.2** Implement `runTurn(chatId, event)` **in `@sobri/core`** (text / callback / scheduler kind + chat/member ids) — telegram must not own generate
- [x] **T52.3** Call `runTurn` only via core T20 serialized Session path; telegram feeds the event, then posts the returned turn result
- [x] **T52.4** Map tool/`askWithOptions` results to adapter-facing turn result shape (text + optional options) — **partial, documented**
- [x] **T52.5** Smoke: mocked model or tool-forced path records Check-in via tool → row in temp DB

**Implementation note:** `packages/core/src/sessionturn.ts` (`runTurn`, `createProductionAgentFactory`, `SessionTurnEvent`, `TurnResult`). `runTurn` always goes through `hub.runTurn` (core T20 mutex) — verified with the same gate/release pattern used for T32's inbound mutex tests, both same-chat serialization and cross-chat independence. Agent construction is **injected** (`RunTurnDeps.createAgent`) rather than hardcoded to `createSobriAgent` — this is what makes the mutex fully testable without a live model, and is exactly the "mocked model or tool-forced path" the ticket allows for T52.5: the smoke test's fake agent calls a real `createSobriTools` tool directly (no LLM involved at all) and asserts the Check-in row lands in a temp DB. `createProductionAgentFactory` is the real wiring (T61 instructions + T24 tools) for whichever channel adapter's boot entry uses it — not wired into `@sobri/telegram` in this batch; confirmed via `grep -rn "mastra" packages/telegram/src` that the adapter still has zero Mastra import.

**T52.4 partial, called out explicitly**: `TurnResult` genuinely has an `askWithOptions?: AskWithOptionsResult` field now (round-trips through `runTurn`, tested) — the contract really is ready, not just claimed. What's still missing is `createProductionAgentFactory` ever *populating* it from a real `generate()` tool-call result — extracting that needs a live model to verify Mastra's actual tool-result shape against, which wasn't available this session. Not guessing at that plumbing untested; tracked as a follow-up once a real model is available to test against.

**T52.4 follow-up landed in T56:** `TurnResult.askWithOptions` was typed `AskWithOptionsResult` — the *inbound* answer to a tap, which no adapter could render outbound. T56 corrected it to `AskWithOptionsRequest` and made `runTurn` attach the default Reminder options for `kind: "reminder"`, so the Reminder path no longer depends on extracting an `askWithOptions` from a live model's tool-call result. That extraction (a real model supplying custom chrome mid-conversation) is still open.

**T79 (must not regress when T52.4 extraction lands):** Telegram now only writes a button Check-in when the tap is on the registered Reminder message — bare `sober`/`slip` ids from an agent-built `askWithOptions` write nothing. Completing the live-model extraction must not reopen a "any sober/slip option id → Check-in" path. See [T79](../../phase1-gaps/issues/04-agent-option-id-collision.md) and the `TurnResult` note in `packages/core/src/sessionturn.ts`.
