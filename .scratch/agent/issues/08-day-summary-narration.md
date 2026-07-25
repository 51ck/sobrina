# T57 — Day Summary narration

Status: resolved

**Problem:** After Deadline, Summary must celebrate/support from core T23 facts — soft line if quiet; never Antistreak scoreboard.

**Done when:** On `kind: deadline` (or Summary) turn, agent reads `daySummaryFacts` tool and narrates Russian Summary: heroes/support; soft line when quiet/soft-line flag; **does not** lead with or list Antistreak; auto-slip framed as fair ledger not moral verdict ([character.md](../../../spec/character.md)).

**Depends on:** T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md)), core T23, T24 ([../core/issues/14-day-summary-fact-bundle.md](../../core/issues/14-day-summary-fact-bundle.md), [../core/issues/15-mastra-tool-bindings.md](../../core/issues/15-mastra-tool-bindings.md)); telegram T40 posts ([../telegram/issues/11-day-summary-delivery.md](../../telegram/issues/11-day-summary-delivery.md))

**Spec / arch links:** [spec/daily-rhythm.md](../../../spec/daily-rhythm.md) (Day Summary), [spec/stats.md](../../../spec/stats.md) (Voice), [spec/character.md](../../../spec/character.md), [CONTEXT.md](../../../CONTEXT.md) (Day Summary)

**Out of scope:** Inventing quiet numeric thresholds; Antistreak rankings; Grammy send

**Tasks:**

- [x] **T57.1** Summary turn loads facts via tool only (no guessed Check-ins)
- [x] **T57.2** Prompt constraints: no Antistreak lead; no shame parade; soft line when quiet flag
- [x] **T57.3** Matter-of-fact kindness for Deadline auto-slip context if mentioned
- [x] **T57.4** Fixture: facts with slips → Summary text omits Antistreak leaderboard language

**Implementation note:** `DAY_SUMMARY_POLICY` in `packages/core/src/turnpolicy.ts` (attached to `kind: "deadline"` turns by `buildTurnPolicy`), `buildSummaryTurnInput` / `createSummaryTurnRunner` / `daySummaryFallbackTurn` in `sessionturn.ts`, `formatDaySummaryFallback` in `daysummary.ts`. Telegram: `postDaySummary` now posts a supplied turn (`packages/telegram/src/daysummary.ts`), wired through `runSchedulerTick`'s `runSummaryTurn` and `main.ts`. Tests: `packages/core/src/summaryturn.test.ts`, `packages/telegram/src/scheduler.test.ts`.

**T57.2's guarantee is structural, not just prompt text.** Core T23's fact bundle has no Antistreak field, so a Summary turn that reads only `daySummaryFacts` *cannot* build a scoreboard. The prompt's real job is stopping the agent reaching for `fullStats` to reconstruct one, and the fixture asserts exactly that: the trace for a Day with slips is `["day-summary-facts"]` — no `full-stats` — and the narration is checked against scoreboard wording (the word «антистрик» plus the shapes it hides behind: «подряд», «рейтинг», «хуже всех», «серия срывов»). Checking the trace is what makes this more than a string assertion about a hand-written reply.

A Summary turn also gets **no** Check-in dialogue rules (T56 introduced the kind, this ticket fills its branch): the Day just closed, so inviting a record would only produce a write the ledger rejects.

**Adapter Summary copy is gone**, the same move T56 made for the Reminder. `formatDaySummary` moved out of `@sobri/telegram` into core as `formatDaySummaryFallback`, and `postDaySummary` posts the turn it is handed. The fallback is only for a *failed* Summary turn — `runSchedulerTick` catches that (shared with T56's Reminder path now, one `turnOrFallback` helper) because the wake is already marked fired, so an unhandled throw would mean no Summary at all for that Day. Beyond the ticket's letter (its "Done when" is agent-side only), but its Out of scope forbids only Grammy send changes, and leaving two sources of Summary prose in the tree would have made "no Antistreak lead" a rule enforced in one of them.

The soft-line and empty-Checklist branches stay driven by core's own `quiet` / `checklistEmpty` flags — no numeric "few sobers" threshold invented anywhere, which the ticket's Out of scope rules out explicitly.
