# T73 — Author-tagged Session transcript buffer

Status: resolved

**Problem:** There is no conversation history anywhere in the repo. `SessionHub` holds identity, a mutex and an idle timer, and says so: *"Ephemeral turn/message history itself is not stored here — the agent board (T52 `runTurn` wiring) is what will actually accumulate and then drop that history on idle close"* (`packages/core/src/session.ts:21-24`). T52 shipped without it; `runTurn` hands the model one string (`packages/core/src/sessionturn.ts:107`). Sobri therefore answers every message as if it were the first. Phase 2 then compounds it: injection caps "the last 20–50 messages" and the Memory writer is fed "the recent exchange" — two tickets consuming a component nobody built.

Author tags are the load-bearing part. In a group, an untagged transcript makes every extracted fact ambiguous about whose it is, and a writer that cannot tell who said «сорвался» will attach it to the wrong person's Member Profile.

**Done when:** Each open Session carries a RAM-only ring of recent turns as `{ memberId, displayName, kind, text, at }`, including **Sobri's own replies**, bounded by both message count and total characters so one long message cannot evict the whole window. `runTurn` records the inbound event and the resulting reply. The buffer is readable by a caller (Phase 2's injector and writer both read it) and is dropped when the Session closes — **after** the close hook has run, so the writer can still see what it is summarising. Restart loses it, exactly as [session.md](../../../spec/session.md) requires. Scheduler wakes append to the same buffer, so a Reminder and the replies to it read as one conversation.

**Depends on:** T72 (something to record), core T20 (`SessionHub`), agent T52 (`runTurn`)

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [spec/memory.md](../../../spec/memory.md) (Injection), [ADR 0004](../../../docs/adr/0004-agentic-session-vs-day.md), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Durable transcript storage; memory extraction (memory board T78); token budgeting of the window (memory board T64 caps what it injects); summarisation of the buffer

**Tasks:**

- [x] **T73.1** Ring buffer on the Session entry: author-tagged records, bounded by count **and** chars
- [x] **T73.2** ~~`runTurn`~~ **`runTurnHeld`** appends the inbound event and the returned reply — see note
- [x] **T73.3** Reader verb for a chat's current window; ~~buffer dropped on close after `onIdleClose` awaits~~ snapshot passed *into* the hook — see note
- [x] **T73.4** Scheduler-driven turns (Reminder, Deadline) append to the same buffer
- [x] **T73.5** Tests: ordering and author tags survive; eviction respects both bounds; the close hook sees the window and it is gone afterwards; a fresh process starts empty

**Implementation note:** Two of this ticket's tasks were written before T72 and were wrong by the time it was built.

**T73.2 named the wrong function.** Since T72 split the turn body, member messages reach `runTurnHeld` via `createMessageTurnRunner` and never touch `runTurn` — only the two scheduler wakes still call it. Appending in `runTurn` would have recorded Reminders and Summaries while missing every member message, which is the entire content the buffer exists for. The append sits in `runTurnHeld`. Because that function is deliberately hub-free, it takes a narrow optional `TranscriptRecorder` instead; `SessionHub` satisfies it structurally, and the interface carries no `runTurn`, so T72's nested-lock deadlock stays impossible by type rather than by discipline.

**T73.3 would have broken the close ordering.** `closeIdle` deletes the Session entry *before* awaiting the hook, and that is load-bearing — it is what lets a message arriving mid-close start a fresh Session instead of queueing behind a closing one. Rather than reorder it, `MemoryRefactorHook` gained a second parameter and receives a snapshot taken just before the delete. Source-compatible with the existing one-arg callers.

**No `displayName`.** Member names do not exist yet (memory board T74); a field nothing can populate is worse than no field. Phase 2 adds it.

Two judgement calls, both about what the Phase 2 memory writer will read: a scheduler wake's "input" is core's own instruction string and is **not** recorded as a member line (the writer would read «Сработало Напоминание» as a person asking for one — the posted Reminder text is recorded instead, so a wake and its replies still read as one conversation); and a blank reply, which is T72's silence signal, is not recorded at all.

Three tests were falsified before being trusted — dropping the single-over-budget-record guard, making `appendTranscript` reset the idle timer, and removing the wake-instruction guard each break exactly one test and nothing else. The idle-timer test is timing-based and can only false-pass, never false-fail.
