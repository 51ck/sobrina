# T79 — Agent-built option ids can collide with Reminder Check-in ids

Status: resolved

**Problem:** A latent ledger-integrity bug, armed by T72 and fired by the completion of agent T52.4.

`postTurnResult` now renders any `askWithOptions` an agent attaches to a conversational turn. The button branch in `createTurnHandler` maps a tapped option id straight through `optionIdToCheckInIntent` into `handleButtonCheckIn`, which writes a real Check-in on the current Day. The Reminder's option ids are the bare strings `sober` and `slip`.

So if the agent ever asks an unrelated closed question and happens to use one of those ids, a tap writes a Check-in the member never intended — a fabricated ledger fact, which is precisely what [spec/vision.md](../../../spec/vision.md)'s authenticity bar forbids.

This is unreachable **today** only because `createProductionAgentFactory` does not yet extract agent-built `askWithOptions` from a live model's tool result — an open item noted in `sessionturn.ts`'s own `TurnResult` doc comment (T52.4). It becomes reachable the moment that lands, and nothing in either ticket connects the two.

**Done when:** A tapped option can only produce a Check-in when it genuinely came from a Check-in question. Either the Reminder's Check-in option ids are namespaced away from anything an agent can mint, or the button branch requires the tapped message to be a registered Reminder (the `ReminderMessageRegistry` already tracks exactly that, for T42's chrome tidy). A test asserts that an agent-built option carrying the id `sober` does **not** write a Check-in.

**Depends on:** T72; interacts with agent T52.4 (extracting agent-built `askWithOptions`) — whichever lands second must not re-open this

**Spec / arch links:** [spec/vision.md](../../../spec/vision.md) (authenticity bar), [spec/agent.md](../../../spec/agent.md) (may not invent ledger outcomes), [CONTEXT.md](../../../CONTEXT.md) (askWithOptions)

**Out of scope:** Redesigning `askWithOptions`; changing the Reminder's user-visible labels

**Tasks:**

- [x] **T79.1** Namespace Check-in option ids, or gate the button branch on a registered Reminder message — gated on `ReminderMessageRegistry` + callback `messageId`
- [x] **T79.2** Test: an agent-built option with a colliding id writes no Check-in
- [x] **T79.3** Cross-reference from agent T52.4 so completing it cannot silently arm this

**Implementation note:** Chose the registry gate (not id namespacing). `NormalizedInboundEvent` carries callback `messageId`; `createTurnHandler` only calls `handleButtonCheckIn` when that id equals the chat's registered Reminder message. Cross-refs: [T52](../../agent/issues/03-session-turn-loop-tools.md) T52.4 note, `TurnResult` doc in `packages/core/src/sessionturn.ts`.
