# T54 — Day resolution in dialogue

Status: resolved

**Problem:** Ambiguous Check-in day must follow core T19 order; agent asks one clarifying question when unclear.

**Done when:** On conversational Check-in, agent uses Day resolution tool (core T19); if `{ unclear: true }`, asks one clarifying question (no multi-question grill); if dayKey returned, proceeds to record/correct tools. No LLM-only day picking that skips the helper.

**Depends on:** T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md)), core T19, core T14/T17 ([../core/issues/10-day-resolution-helper.md](../../core/issues/10-day-resolution-helper.md), [../core/issues/05-record-check-in-verb.md](../../core/issues/05-record-check-in-verb.md), [../core/issues/08-late-fix-until-next-reminder.md](../../core/issues/08-late-fix-until-next-reminder.md))

**Spec / arch links:** [spec/daily-rhythm.md](../../../spec/daily-rhythm.md) (Day resolution), [CONTEXT.md](../../../CONTEXT.md) (Day resolution), [spec/agent.md](../../../spec/agent.md)

**Out of scope:** Natural-language date parser inside core helper; inventing fixability rules in the prompt

**Tasks:**

- [x] **T54.1** Prompt: always use Day resolution tool before recording when day is not explicit in structured event
- [x] **T54.2** Unclear → one clarifying question; wait for next turn
- [x] **T54.3** Clear dayKey → call record or correct tool as appropriate (open Day vs late-fix period)
- [x] **T54.4** Smoke/fixture: unclear path asks; explicit path records once

**Implementation note:** `DAY_RESOLUTION_POLICY` + `buildTurnContext` in `packages/core/src/turnpolicy.ts` (composed by `buildTurnInstructions`), store-backed resolution in the new `packages/core/src/checkinday.ts`, `resolveDay` tool rebound to it in `tools.ts`. Tests: `checkinday.test.ts` (branches), `checkinturn.test.ts` (turn fixtures), `turnpolicy.test.ts` (policy text), `tools.test.ts` (tool shape).

**Where T54.3's record-vs-correct decision lives:** in **core, not the prompt.** `resolveCheckInDay` returns `{ dayKey, accepts }` with `accepts: "record" | "correct" | "none"`, derived from the Day row, the ADR 0005 fence, and the member's own Check-in row. The policy block only maps `accepts` → verb and restates no fixability rule — this ticket's Out of scope, and a second source of truth the model could disagree with the ledger from.

`accepts` is **member-aware**, which fixes a real dead end: a closed Day inside the window whose member has no Check-in row (joined the Checklist after Deadline) accepts neither verb — `correctCheckIn` throws `CheckInNotFoundError`, `recordCheckIn` throws `DayClosedError`. That state now returns `"none"` and the prompt says so plainly, instead of naming a verb that always throws. Day-level fixability still drives T19's branch order unchanged (a member's rows never change which Day the speech is *about*); only the verb choice is member-level.

**Why a new module:** `dayresolution.ts` (T19) is documented as pure/no-store and `latefix.ts` owns the fence, while `tools.ts`'s own contract is "thin, validated wrappers". The store-backed composition of the two had grown real logic inside the Mastra binding module, so it moved to `checkinday.ts`, which also reads each Day's state at most once per resolution (the branch order and the verb choice ask about overlapping keys — previously up to four `getDay` reads and two fence computations per call).

**T54.1 needed more than a clause:** the tool takes a `YYYY-MM-DD` key, so a prompt telling the agent to pass «за вторник» straight through would loop forever on `unclear`. The policy now states the key format, the tool's `explicitDay` schema carries a `.describe()` saying the same, and the turn context states the chat's current Day key **and timezone** as the anchor for relative days. `buildTurnInstructions` takes an injectable `now` so that key is testable.

An unset `reminderTime` makes the fence uncomputable and `isLateFixAllowed` throws — that would have broken a tool whose contract is to always answer, so `checkinday.ts` reads it as "not fixable" (tested) while letting any other error propagate. The real configuration gap still surfaces when `correctCheckIn` is called.

T54.2 is a **policy clause plus a fixture**, not enforced in code: `runTurn` cannot tell a question from a statement, and gating writes on "did the last turn ask?" needs turn history Phase 1 Sessions don't keep. The fixture proves the unclear branch is reachable and that a policy-following turn writes nothing on it — `toolCalls` is exactly `["resolve-day"]`, the reply holds exactly one `?`, no Check-in row appears.

The three turn fixtures share one `policyFollowingAgent`, so each varies only ledger state: unclear → asks; open Day → `["resolve-day", "record-check-in"]`; closed-but-fixable Day with a row → `["resolve-day", "correct-check-in"]` and the stored status flips to `sober`. Traces come from T53's tool wrapper, so "records exactly once" is observed, not asserted by the fake agent about itself. Late-fix fixtures pin a same-calendar rhythm (Reminder 20:00 / Deadline 23:00) so the fence is always tomorrow's Reminder — no wall-clock flake — and the timezone case pins `now` outright.
