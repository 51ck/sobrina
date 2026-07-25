# T24 — Mastra tool bindings (verbs only)

Status: resolved

**Problem:** Agent must call durable verbs through tools; narrative cannot bypass ledger.

**Done when:** Mastra tools in `@sobri/core` wrap record/correct Check-in, Checklist, settings read/update, full stats, Day resolution helper, askWithOptions, daySummaryFacts, Deadline/Reminder actions as appropriate; tools return verb results; smoke test that a tool invokes store (no live model required if Mastra allows mocked tool exec). Character prompt / MODEL_ID wiring left to agent board where needed.

**Depends on:** T11–T23 as applicable ([02](02-chat-settings-durable-verbs.md)–[14](14-day-summary-fact-bundle.md)); foundation env for `MODEL_ID` optional for this theme's smoke

**Spec / arch links:** [architecture.md](../../../tech/architecture.md) (Mastra placement; durable verbs vs agent), [spec/agent.md](../../../spec/agent.md) (conflict rule)

**Out of scope:** Character.md prompt pack; Day Summary prose; Telegram adapter; Profile/Diary tools (Phase 2)

**Tasks:**

- [x] **T24.1** Tool module layout under `@sobri/core` (register list)
- [x] **T24.2** Tools: Check-in record + correct; Checklist join/leave/remove
- [x] **T24.3** Tools: settings get/update; fullStats; day resolution
- [x] **T24.4** Tools: askWithOptions passthrough; daySummaryFacts
- [x] **T24.5** Smoke: invoke one write tool against temp DB → row visible; lint/typecheck clean

**Implementation note:** `packages/core/src/tools.ts`. First external runtime dependency added to `@sobri/core` (`@mastra/core` + `zod`, imported only via the `@mastra/core/tools` and `@mastra/core/request-context` subpaths). `createSobriTools(store)` returns 11 `createTool()`-wrapped verbs. Deliberately does **not** expose Deadline/Reminder as tools — those are scheduler-driven (T21), not conversational; letting the model manually fire a Deadline would let narrative bypass the ledger's own timing (spec/agent.md conflict rule). `resolveDay`'s tool is backed by a composed store-backed helper that gathers open/previous-Day state to feed the pure T19 `resolveDay`. **Superseded by agent T54** ([../agent/issues/05-day-resolution-in-dialogue.md](../agent/issues/05-day-resolution-in-dialogue.md)): that helper moved out of `tools.ts` into `checkinday.ts` as `resolveCheckInDay`, the tool now also takes `memberId`, and the result is `{ dayKey, accepts }` (`"record" | "correct" | "none"`) rather than a bare `{ dayKey }`. `get-settings` uses `getOrCreateChat` (not `getSettings`) so a brand-new chat's first read returns defaults instead of throwing — consistent with `ensureOpenDay`/`recordCheckIn` already lazily creating chats elsewhere in the package. `record-check-in` always auto-joins (`joinAndRecordCheckIn`), matching spec/checklist.md's "Check-in from a non-member joins Checklist then records". Smoke tests call `tool.execute!(input, ctx)` directly with a minimal `{ requestContext: new RequestContext() }` context, bypassing the full Agent runtime (`cavecrew-reviewer` also flagged testing gaps this way, which is exactly what surfaced the one real bug below). Reviewed by `cavecrew-reviewer` — 1 confirmed bug (`resolveDayForChat`'s `explicitDayFixable` used `isLateFixAllowed` alone, which returns `false` for a still-open Day, so naming today explicitly wrongly came back `unclear`; fixed, with a regression test) + 2 flagged risks judged to be deliberate, already-established codebase patterns (lazy chat creation; checklist auto-join), not changed.
