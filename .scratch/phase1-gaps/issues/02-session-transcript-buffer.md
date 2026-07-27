# T73 — Author-tagged Session transcript buffer

Status: ready-for-agent

**Problem:** There is no conversation history anywhere in the repo. `SessionHub` holds identity, a mutex and an idle timer, and says so: *"Ephemeral turn/message history itself is not stored here — the agent board (T52 `runTurn` wiring) is what will actually accumulate and then drop that history on idle close"* (`packages/core/src/session.ts:21-24`). T52 shipped without it; `runTurn` hands the model one string (`packages/core/src/sessionturn.ts:107`). Sobri therefore answers every message as if it were the first. Phase 2 then compounds it: injection caps "the last 20–50 messages" and the Memory writer is fed "the recent exchange" — two tickets consuming a component nobody built.

Author tags are the load-bearing part. In a group, an untagged transcript makes every extracted fact ambiguous about whose it is, and a writer that cannot tell who said «сорвался» will attach it to the wrong person's Member Profile.

**Done when:** Each open Session carries a RAM-only ring of recent turns as `{ memberId, displayName, kind, text, at }`, including **Sobri's own replies**, bounded by both message count and total characters so one long message cannot evict the whole window. `runTurn` records the inbound event and the resulting reply. The buffer is readable by a caller (Phase 2's injector and writer both read it) and is dropped when the Session closes — **after** the close hook has run, so the writer can still see what it is summarising. Restart loses it, exactly as [session.md](../../../spec/session.md) requires. Scheduler wakes append to the same buffer, so a Reminder and the replies to it read as one conversation.

**Depends on:** T72 (something to record), core T20 (`SessionHub`), agent T52 (`runTurn`)

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [spec/memory.md](../../../spec/memory.md) (Injection), [ADR 0004](../../../docs/adr/0004-agentic-session-vs-day.md), [tech/architecture.md](../../../tech/architecture.md)

**Out of scope:** Durable transcript storage; memory extraction (memory board T78); token budgeting of the window (memory board T64 caps what it injects); summarisation of the buffer

**Tasks:**

- [ ] **T73.1** Ring buffer on the Session entry: author-tagged records, bounded by count **and** chars
- [ ] **T73.2** `runTurn` appends the inbound event and the returned reply
- [ ] **T73.3** Reader verb for a chat's current window; buffer dropped on close **after** `onIdleClose` awaits
- [ ] **T73.4** Scheduler-driven turns (Reminder, Deadline) append to the same buffer
- [ ] **T73.5** Tests: ordering and author tags survive; eviction respects both bounds; the close hook sees the window and it is gone afterwards; a fresh process starts empty
