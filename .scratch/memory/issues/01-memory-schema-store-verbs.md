# T63 — Memory schema + store verbs

Status: resolved

**Problem:** Phase 1 ships no memory tables at all (core T10 ledger schema, agent T59 stub). Phase 2 needs three durable stores with two different keys — a **Member Profile keyed by member alone**, carried across every chat that member shares with Sobri ([ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)); a **Chat Profile** per chat; and a **Diary** of dated entries where a Day's content is an ordered list of appended notes rather than one rewritten blob ([ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md)). The writer also runs outside every existing lock — `closeIdle` deletes the Session entry *before* awaiting the close hook (`packages/core/src/session.ts:126-129`), so T66's "reuse the per-chat mutex" is not satisfiable with the mutex that ticket means.

**Done when:** A migration adds Member Profile (keyed by member), Chat Profile (keyed by chat), and Diary notes keyed `(chat, Day key, seq)`, all holding free-form markdown bodies. Store verbs exist for: read/write Member Profile, read/write Chat Profile, read a Day's notes in order, append a note, replace a Day's notes wholesale (compaction only), list the last N Days newest-first, and read a date range. Day keys come from the existing Day identity rules (core T13 / [ADR 0002](../../../docs/adr/0002-overnight-deadline-day-key.md)) — memory never invents its own date scheme, and the Day key is **not** foreign-keyed to `days`, because `days` rows are only created by `ensureOpenDay` and a chat where nobody has checked in has none; a Session close there must not fail, and memory must never open a ledger Day as a side effect. Chat-scoped verbs are chat-scoped by signature; the Member Profile verb is deliberately not. A `withChatMemoryLock(chatId, fn)` serialises every memory write, chained the same way `SessionHub.runTurn` chains at `session.ts:87-93`, so a writer running after its Session entry is gone still cannot interleave with another. Fresh install and upgrade-over-Phase-1 both migrate cleanly.

**Depends on:** core T10 (ledger schema / migrations), core T13 (Day identity)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md), [ADR 0003](../../../docs/adr/0003-memory-markdown-and-injection.md), [ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md), [architecture.md](../../../tech/architecture.md) (SQLite ownership)

**Out of scope:** Injection, recall, writer prompt, caps enforcement (T64–T68); agent-facing tools (T69); member name/gender capture (T74); embeddings; FTS5 (T65 explains why)

**Tasks:**

- [x] **T63.1** Migration (new id — never edit a shipped one, `isApplied` skips by id): Member Profile per member; Chat Profile per chat; Diary notes per `(chat, Day key, seq)` — migration `008`
- [x] **T63.2** Metadata columns beside the free-form body — `body_chars` (the budget unit, so T64/T68 need not re-measure), `created_at` / `updated_at`, `revision` for optimistic concurrency, and `source` (closing Session id) as the writer's idempotency key
- [x] **T63.3** Chat-scoped tables cascade from `chats(id)` like every other table; Day key deliberately unconstrained
- [x] **T63.4** Profile read/write verbs — member-keyed and chat-keyed, distinct signatures
- [x] **T63.5** Diary verbs: read-day-ordered / append-note / replace-day (compaction) / last-N-days / range
- [x] **T63.6** `withChatMemoryLock` wrapping every memory write verb
- [x] **T63.7** Tests: append ordering and `seq` monotonicity; replace-day touches only that Day; last-N ordering; range boundaries; a chat's Diary and Chat Profile never reachable from another chat; the same Member Profile reachable from two chats; a close in a chat with no `days` row does not throw; `migrate()` run twice is a no-op

**Implementation note:** Migration `008` + `packages/core/src/memory.ts`. Write verbs are async and hold `withChatMemoryLock` (Session mutex is gone by the time `onIdleClose` runs). Diary `source` unique index powers append idempotency. `writeMemberProfile` takes a `chatId` only for that lock — the row stays member-keyed.
