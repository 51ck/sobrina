# Phase 1 gaps

Two things Phase 1 documented as its own work and closed without delivering. Both were found while reviewing the Phase 2 memory board ([`.scratch/memory/`](../memory/spec.md)); neither is memory work, and Phase 2 cannot start on top of them.

IDs **T72–T73**, plus **T78–T79** raised by reviewing T72's own diff.

## Why

Phase 1 reads `resolved` across every board. It is not. Two components that later tickets were told to build on do not exist:

1. **Sobri never sees free text.** `createTurnHandler` (`packages/telegram/src/turn.ts:58-62`) handles a mapped button callback and drops everything else into `logTurn`. Nothing calls `runTurn` for a `message` turn. In production Sobri generates only on scheduler wakes (`packages/telegram/src/main.ts:88-95`). A member typing «сорвался вчера» gets a log line. Telegram T37 ticked `T37.2 wire Session turn to Mastra/core tools` and its own implementation note says *"T37.2 is not wireable yet"* — true at the time, because agent T52 did not exist. T52 then landed and nobody closed the loop.

2. **There is no conversation history.** `SessionHub` owns identity, a mutex and an idle clock; its doc comment states the plan outright — *"The agent board (T52 `runTurn` wiring) is what will actually accumulate and then drop that history on idle close"* (`packages/core/src/session.ts:21-24`). T52 shipped without it, and `runTurn` passes a single string to the model (`packages/core/src/sessionturn.ts:107`).

Phase 2's injection ticket caps "the last 20–50 messages" and its writer ticket consumes "the recent exchange". Both name inputs that no code produces.

## Themes

1. **T72** Free-text turn wiring — group speech reaches `runTurn`, agent replies
2. **T73** Author-tagged Session transcript buffer — the history both Phase 2 injection and the writer read
3. **T78** Poll loop head-of-line blocking — a model round-trip in one chat must not stall every other chat
4. **T79** Agent-built option ids can collide with the Reminder's Check-in ids

T78 and T79 are **T72 fallout**, found reviewing its diff rather than planned up front. T78 is a live regression the moment T72 ships (grammy polls sequentially, and T72 put a model call in that loop). T79 is latent until agent T52.4 lands, and would then let a tapped button write a Check-in nobody intended. **All four themes on this board are resolved.**

## Build order

```text
T72 free-text turn wiring          (resolved)
  → T78 poll loop concurrency      (resolved)
  → T73 transcript buffer          (resolved)
  → T79 option id collision        (resolved — registry gate)
  → Phase 2 memory board (T63–T69, T74–T77)
```

## Non-goals

- Adapter NLU or heuristics that invent Check-in statuses — T37's rule stands, classification is the agent's job
- Durable transcript storage: the buffer is RAM, dropped on Session close, exactly as [session.md](../../spec/session.md) says
- Memory of any kind (that is the Phase 2 board)
- Re-opening telegram T37 as a ticket — it is closed and its note is honest about why; T72 is the follow-through

## Related

- Telegram board: [08-free-text-check-in-handoff.md](../telegram/issues/08-free-text-check-in-handoff.md) (T37 — the note that deferred this)
- Core board: [11-session-hub.md](../core/issues/11-session-hub.md) (T20 — the doc comment that deferred history)
- Agent board: [03-session-turn-loop-tools.md](../agent/issues/03-session-turn-loop-tools.md) (T52 — where both were meant to land)
- Memory board: [spec.md](../memory/spec.md) — blocked on this board
