# T64 — Turn injection (speaker Profile + roster + Chat Profile + digest)

Status: resolved

**Problem:** Every agent turn needs stable context without an unbounded prompt. Four slices, each capped: the **speaker's** Member Profile in full, a one-line roster for the other Checklist members so nobody is misnamed or misgendered, the Chat Profile, and a digest derived on read from the last few Diary Days ([ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)). Loading every member's full Profile each turn is the rejected shape — in a six-person group it is the largest block in the prompt and it changes whenever anyone's Profile is edited.

Two further problems this ticket owns. **Budgets have no unit:** there is no tokenizer in the repo, and adding one ties the caps to a provider that `MODEL_ID` is designed to swap. **The Day Summary can leak:** agent T57 shipped the Summary as facts-only and proved it with a trace assertion; injecting a digest on every turn quietly reopens that door, and a Summary line like «Аня держится, хоть у неё суд» is one prompt away.

**Done when:** `buildTurnContext` injects the four slices inside a documented budget. Budgets are **character** constants in one module with a single `estimateTokens` divisor — deterministic, provider-independent, and the *same* estimator T68 enforces against, so "nothing persisted exceeds what injection would truncate" is a one-line assertion rather than a hope. The digest is derived on read from the last 3–7 Days, joining each Day's notes in order, computed from the chat's current Day key and never from the wall clock, so the same stored state renders byte-identically between turns. Empty slice injects nothing at all — an empty-memory chat has the same prompt it had before memory shipped. Injected Diary material carries dates. Over-budget digest drops whole oldest Days, never a partial one; the Profiles are **never** truncated at read time — over-cap there is a T68 bug, and this ticket logs it rather than silently chopping the tail, which is where the newest facts live.

Assembly order is fixed and tested, because prefix caching is live money on this prompt (measured system prompt ≈ 7 500 chars ≈ 2 700 tokens): peer foundation → face card → turn policy → Chat Profile → speaker Profile + roster → digest → `buildTurnContext` ids. Memory never goes above the policy blocks; the slices are ordered least-volatile first.

**Reminder and Deadline turns receive no digest and no Diary material at all** — those turns address the whole group and nobody asked them a question.

**Depends on:** T63, T74; phase1-gaps T73 (transcript buffer); core T20 (Session hub), agent T52 (turn loop / `turnpolicy.ts`), agent T57 (Summary facts-only trace)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Injection), [spec/session.md](../../../spec/session.md), [ADR 0003](../../../docs/adr/0003-memory-markdown-and-injection.md), [ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)

**Out of scope:** Recall (T65); deciding *what* gets written (T66/T67); what may be *said* from injected material (T75); trimming on write (T68); final budget numbers ([backlog.md](../backlog.md))

**Tasks:**

- [x] **T64.1** Budget constants in one module, expressed in characters, with a single documented `estimateTokens` divisor shared with T68
- [x] **T64.2** Derived digest from the last N Days, notes joined in order, clock-free and deterministic (no stored digest)
- [x] **T64.3** Speaker's Member Profile + roster line + Chat Profile injection, each capped; Session history capped from T73's buffer
- [x] **T64.4** Deterministic oldest-first digest truncation at Day boundaries; Profiles never truncated at read — log instead
- [x] **T64.5** Fixed assembly order; a golden-prompt test asserting the order and byte-identical output across two calls on unchanged state
- [x] **T64.6** Turn-kind gating: `reminder` and `deadline` turns get no digest and no Diary material; extend agent T57's Summary trace assertion
- [x] **T64.7** Tests: empty memory injects nothing; over-budget truncates predictably; dates survive into the prompt; total budget respected across all slices plus history; a non-speaking member's full Profile never appears

## Implementation notes

- `packages/core/src/memorybudget.ts` — `CHARS_PER_TOKEN = 2.5`, `estimateTokens`, starting char caps (upper end of spec ranges). Shared with T68.
- `packages/core/src/turninjection.ts` — `buildTurnMemoryInjection` (+ digest/roster/history helpers). Digest window keyed by chat `todayKey`, not wall clock. Over-cap Profiles log `memory.injection.truncated{slice=…}` and still inject in full.
- `buildTurnInstructions` (`sessionturn.ts`) assembly: Character → policy → memory blocks → turn-context ids. Session history from optional `readTranscript` (wired from `SessionHub` in telegram `main.ts` and Reminder/Summary runners).
- Reminder / Deadline omit Diary digest; T57 Summary suite asserts deadline instructions carry no Diary leak.
- Tests: `memorybudget.test.ts`, `turninjection.test.ts`, plus T64.6 case in `summaryturn.test.ts`.
