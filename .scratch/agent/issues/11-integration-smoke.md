# T60 — Integration smoke (agent + Session + handoff)

Status: resolved

**Problem:** Prove agent board slices work together before calling Phase 1 agent path done.

**Done when:** Documented smoke path: Session turn with text Check-in → tool write → Russian ack; Reminder turn → defaults; Summary turn → no Antistreak lead; `bun run lint` + `bun run typecheck` clean for touched packages. Telegram delivery may be stubbed if T35/T40 not running.

**Depends on:** T52–T59 as applicable ([03](03-session-turn-loop-tools.md)–[10](10-phase-1-memory-stub.md)); telegram T32/T37 optional for full E2E ([../telegram/issues/03-inbound-event-session-hub.md](../../telegram/issues/03-inbound-event-session-hub.md), [../telegram/issues/08-free-text-check-in-handoff.md](../../telegram/issues/08-free-text-check-in-handoff.md))

**Spec / arch links:** [spec/roadmap.md](../../../spec/roadmap.md) Phase 1, [architecture.md](../../../tech/architecture.md)

**Out of scope:** Declaring product Phase 1 complete; load testing; deploy

**Tasks:**

- [x] **T60.1** Script or test doc: Check-in conversation smoke against temp DB
- [x] **T60.2** Reminder + Summary turn smoke (facts fixtures)
- [x] **T60.3** fullStats narration smoke
- [x] **T60.4** Lint + typecheck gate on agent-touched packages

**Implementation note:** `packages/core/src/integrationsmoke.test.ts`. Each turn kind already had its own unit-level fixture from T54–T58 (`checkinturn.test.ts`, `reminderturn.test.ts`, `summaryturn.test.ts`, `progressturn.test.ts`); this file's contribution is running all four **in sequence over one shared `SessionHub` + temp SQLite + one traced tool register list** — text Check-in (`resolve-day` → `record-check-in`, Russian ack) → Reminder wake (defaults attached, ledger untouched) → Deadline close → Summary turn (`day-summary-facts`, no Antistreak wording) → a later progress question (`full-stats`, still no Antistreak) — asserting the tool trace grows by exactly one call at each step (`["resolve-day"]` → `[..., "record-check-in"]` → `[..., "day-summary-facts"]` → `[..., "full-stats"]`), which is the thing no single ticket's fixture could prove on its own: that the four slices actually compose, not just each work in isolation. `bun run lint` (oxlint) and `bun run typecheck` both clean across `@sobri/core` and `@sobri/telegram`; full suite 480 pass / 0 fail.
