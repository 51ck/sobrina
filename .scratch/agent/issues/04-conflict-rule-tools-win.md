# T53 — Conflict rule (tools win)

Status: resolved

**Problem:** Narrative must not override ledger/tool results.

**Done when:** Prompt + turn policy state conflict rule from [agent.md](../../../spec/agent.md); agent instructed to call tools before asserting Check-in/streak/заморозка facts; test or eval fixture shows assistant does not claim a status without a tool result in the turn trace (lightweight).

**Depends on:** T51 ([02-character-and-authority-prompts.md](02-character-and-authority-prompts.md)), T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md))

**Spec / arch links:** [spec/agent.md](../../../spec/agent.md) (Conflict rule), [spec/stats.md](../../../spec/stats.md), [spec/character.md](../../../spec/character.md)

**Out of scope:** Perfect jailbreak resistance; re-coding streak walk in the prompt

**Tasks:**

- [x] **T53.1** Prompt clause: ledger and tool results win over guess/narrative
- [x] **T53.2** Prompt clause: do not bypass Grace Token / status rules; never invent numbers
- [x] **T53.3** Fixture/smoke: turn that answers "какой у меня streak?" must call `fullStats` (or equivalent) before numeric claim — or refuse if tools unavailable

**Implementation note:** `packages/core/src/turnpolicy.ts` (`TOOL_AUTHORITY_POLICY`, `buildTurnContext`) + `buildTurnInstructions` in `sessionturn.ts`, wired into `createProductionAgentFactory`. Fixture helpers in `packages/core/src/test-helpers.ts`.

Turn policy is a **separate module from `characterprompt.ts`**: face voice (T51/T61) and turn rules do not share a string, so a Character card edit cannot soften the conflict rule, and the policy text is assertable without constructing an agent. Composition order is Character → policy → turn context. The peer foundation still states the same rule in persona voice (T51's own contract) — `turnpolicy.ts` is marked as the operational wording and the place to edit when the rule changes.

`buildTurnContext` states `chatId` / `memberId` because the conflict rule is otherwise unfollowable: core T24 tools take those as arguments, so a turn that never states them cannot call a tool at all. Labelled call-time data ("никаких id в речи"); unknown author → the block tells the agent to ask who is meant rather than invent a `memberId`. It takes a plain `TurnContextIds` bundle, not a `SessionTurnEvent`, so the policy module has no import back into the turn loop.

T53.3 is a **turn-trace fixture, not a live-model eval** (ticket allows "lightweight"; the model-obedience question belongs to the eval this ticket's Out of scope already sets aside). The trace is *observed*, not written by the fake agent: `traceToolCalls` Proxies each tool and appends its id only after `execute` **resolves**, so a throwing tool contributes no entry — the trace means "tool results this turn had". `claimsLedgerFactWithoutToolResult` then flags a reply that asserts a ledger fact with no ledger tool in the trace. `statesLedgerFact` is narrower than "contains a digit" (which would fire on «в 21:00»): a number next to a ledger word, or a bare «заморозка есть/нет». Ledger tool ids are read off the tool objects, so a rename cannot silently blind the fixture.

Three turns run through the real `runTurn` + real `createSobriTools` against a temp DB: compliant (calls `fullStats`, quotes only its fields — including `hasGraceToken`, not a guessed «заморозка есть»), violating (states a streak with an empty trace → flagged), and tool-unavailable (`fullStats` rejects → agent replies «сейчас не могу посмотреть», no number, no violation).

**Found while testing (separate defect, not fixed here):** `recordCheckIn` passes a hardcoded `0` as `currentStreak` to `maybeEarnGraceToken`, so a Grace Token is never earned through the Check-in path — filed as [core T26](../../core/issues/17-grace-token-earn-never-fires.md). This fixture grants the token explicitly to stay stable either side of that fix.
