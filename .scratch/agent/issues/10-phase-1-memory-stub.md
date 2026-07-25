# T59 — Phase 1 memory stub (no Profile/Diary impl)

Status: resolved

**Problem:** Session/architecture mention memory hooks; Phase 1 must not ship Profile/Diary tables or fake persistence theater.

**Done when:** Agent turn injection uses empty/stub Profile + empty digest (or omits); memory write/recall/refactor tools **absent or no-op** with clear Phase 2 TODO; idle Session close refactor hook remains no-op (core T20); prompt does not claim saved memory. No «я сохранила».

**Depends on:** T51 ([02-character-and-authority-prompts.md](02-character-and-authority-prompts.md)), T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md)), core T20 ([../core/issues/11-session-hub.md](../../core/issues/11-session-hub.md))

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md), [ADR 0003](../../../docs/adr/0003-memory-markdown-and-injection.md), [architecture.md](../../../tech/architecture.md) (Profile/Diary Phase 2), [spec/roadmap.md](../../../spec/roadmap.md) Phase 2

**Out of scope:** Profile/Diary schema; hybrid injection caps; manners correction persistence; diary refactor quality. **Phase 2 follow-up (not this theme):** agent T62 (Diary continuity + Character marks, per spec/character.md "Character and Diary") and the Profile/Diary schema + recall/refactor tools spec/roadmap.md Phase 2 calls for — both need the schema this ticket explicitly excludes, so they land as new tickets once Phase 2 starts, not as an extension of T59's stub.

**Tasks:**

- [x] **T59.1** Turn context: stub/empty memory fields only
- [x] **T59.2** Do not register real Profile/Diary write tools in Phase 1 (or register no-ops that return "not available yet")
- [x] **T59.3** Prompt: no persistence narration; no dossier dump
- [x] **T59.4** Document Phase 2 follow-up board expectation in theme Out of scope / Related

**Implementation note:** Every guarantee here already held by construction from earlier tickets — core T20's `onIdleClose` defaults to a no-op, core T24 (`tools.ts`) never registered a memory verb, T51's `SOBRI_PEER_FOUNDATION` already forbids «я сохранила» — so T59's actual work is locking all four as one Phase 1 contract rather than four guarantees nobody re-checks together: `packages/core/src/memorystub.test.ts` asserts the exact registered-tool-id set has no `profile`/`diary`/`memory` verb, `buildTurnContext` (`turnpolicy.ts`) injects no Profile/Diary trace, the persistence-narration line still stands, and a Session with no `onIdleClose` configured still closes cleanly on idle. `tools.ts`'s header comment now states the Phase 2 TODO explicitly (agent T62/T63 add the tools once the schema exists) so the absence reads as deliberate, not an oversight.
