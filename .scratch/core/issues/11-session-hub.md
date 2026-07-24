# T20 — Session hub

Status: resolved

**Problem:** One in-flight Session per chat; serialized turns; idle close. Distinct from Day.

**Done when:** `getOrStart(chatId)`, per-chat mutex/queue, idle timeout reset on activity, idle → close → drop ephemeral history; process restart loses RAM Session only; optional 1–2s coalesce hook stub for button spam (no answer delay). Exact idle minutes locked in this theme.

**Depends on:** foundation packages ([../foundation/spec.md](../../foundation/spec.md)); no hard depend on ledger for hub itself (may call refactor no-op hook)

**Spec / arch links:** [spec/session.md](../../../spec/session.md), [ADR 0004](../../../docs/adr/0004-agentic-session-vs-day.md), [architecture.md](../../../tech/architecture.md) (Session hub)

**Out of scope:** Profile/Diary refactor implementation (Phase 2 — provide empty/no-op hook); Grammy wiring; Mastra generate body (T24/agent)

**Tasks:**

- [x] **T20.1** Lock idle timeout minutes in core constant (within spec ~5–10; document choice)
- [x] **T20.2** `getOrStart(chatId)` — at most one Session per chat; create if none
- [x] **T20.3** Per-chat turn serialization (mutex/queue) — overlapping turns cannot interleave generates
- [x] **T20.4** Activity resets idle timer; idle fires → close Session → invoke memory-refactor hook (no-op in Phase 1) → drop ephemeral history
- [x] **T20.5** Optional coalesce window 1–2s for burst events — not used to delay ordinary answers; document
- [x] **T20.6** Tests: single Session; mutex ordering; idle close; restart has no durable Session row required

**Implementation note:** `packages/core/src/session.ts`. RAM-only class (`SessionHub`), no store — matches "process restart loses RAM Session only" by construction (no durable row to lose). Idle timeout locked at 7 minutes (`SESSION_IDLE_TIMEOUT_MS`, mid of spec's 5–10 min range). `runTurn` mutex: chains a per-chat queue that always settles regardless of a turn's own outcome, so a rejected turn never blocks the next queued one; the caller still gets the real rejection. `createCoalescer` is a standalone trailing-call debounce utility (T20.5) — not wired into `runTurn` or any turn path, exists for a future burst-event source to opt into. Ephemeral turn/message history itself isn't stored here yet (nothing to drop in Phase 1); that lands with agent board T52's `runTurn` wiring. Reviewed by `cavecrew-reviewer` — 2 medium findings (unhandled rejection risk if a custom `onIdleClose` hook rejects; a too-tight timing margin in the coalescer test), both fixed.
