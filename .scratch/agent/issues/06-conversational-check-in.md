# T55 — Conversational Check-in (record / late fix)

Status: resolved

**Problem:** Speech like «я сегодня трезвый» must become tool-backed Check-in; late fix until next Reminder uses core T17.

**Done when:** Agent maps sober/slip intent to `recordCheckIn` / `correctCheckIn` tools only; join via Check-in uses Checklist tools as core composes; acknowledges late sober fix and заморозка refund **from tool result** without drama spiral ([character.md](../../../spec/character.md)). No closed-Day T14 writes.

**Depends on:** T54 ([05-day-resolution-in-dialogue.md](05-day-resolution-in-dialogue.md)), core T14, T15, T17, T12 ([../core/issues/05-record-check-in-verb.md](../../core/issues/05-record-check-in-verb.md), [../core/issues/06-grace-token-rules.md](../../core/issues/06-grace-token-rules.md), [../core/issues/08-late-fix-until-next-reminder.md](../../core/issues/08-late-fix-until-next-reminder.md), [../core/issues/03-checklist-membership-verbs.md](../../core/issues/03-checklist-membership-verbs.md))

**Spec / arch links:** [spec/daily-rhythm.md](../../../spec/daily-rhythm.md), [spec/stats.md](../../../spec/stats.md), [spec/character.md](../../../spec/character.md) (Late fixes), [ADR 0005](../../../docs/adr/0005-late-fix-until-next-reminder.md)

**Out of scope:** Button chrome (telegram T36); Grace Token arithmetic in agent code

**Tasks:**

- [x] **T55.1** Prompt examples: sober / slip intents → appropriate tools (`recordCheckIn` / `correctCheckIn`) (Russian)
- [x] **T55.2** Open Day → `recordCheckIn`; closed Day in late-fix period → `correctCheckIn` only
- [x] **T55.3** Narrate tool outcomes (including refund) without moral verdict spiral
- [x] **T55.4** Smoke: slip then late sober fix uses correct tool order against temp DB

**Implementation note:** `CHECK_IN_POLICY` in `packages/core/src/turnpolicy.ts` (composed by `buildTurnInstructions`), plus refund reporting on the T24 `correct-check-in` tool. Fixtures in `packages/core/src/checkinturn.test.ts`; policy text in `turnpolicy.test.ts`.

**T55.2 needed no new prompt rule:** T54 already made the verb choice a ledger fact (`accepts`), so this block covers only speech → intent and never restates the late-fix window. Join-via-Check-in is likewise left to the verb — `recordCheckIn` auto-joins (core T14.3), and the policy explicitly tells the agent *not* to call `joinChecklist` first. The fixture proves it: a member absent from the Checklist ends up on it with a trace of exactly `["resolve-day", "record-check-in"]`.

**T55.3 required a tool change, not just wording.** «Заморозка вернулась» was unsayable from tool results: `correctCheckIn` refunds the token but `writeSober` clears `spent_grace_token` before reading the row back, so its return value looks identical whether a refund happened or not — the agent could only have guessed. The `correct-check-in` tool now returns `{ checkIn, graceTokenRefunded, hasGraceToken }` (nested, matching the shape core T27 will produce, so that fix won't change the tool's output shape again).

`graceTokenRefunded` is deliberately narrower than "the old row spent a token": `refundGraceToken` is cap-1, so a member who re-earned a token in the meantime gets nothing back and must not be told otherwise — the tool checks whether a token was already held and reports `false` in that case (tested). The two pre-reads sit outside the verb's transaction. They are safe **because nothing awaits between them and the verb and `bun:sqlite` is synchronous** — not because of the Session mutex: `@sobri/telegram`'s button path calls `correctCheckIn` directly, outside `SessionHub.runTurn`, so a second writer already exists today. It is still a workaround, so the proper fix — the verb reporting its own refund from inside the transaction — is filed as [core T27](../../core/issues/18-correctcheckin-refund-invisible.md).

T55.4 runs the two turns in order against one temp DB with a held token: turn 1 «я сорвался» on the open Day traces `["resolve-day", "record-check-in"]`, writes `minor_slip` and spends the token; the Day is then closed; turn 2 «я всё-таки был трезвый» traces `["resolve-day", "correct-check-in"]`, flips the status to `sober`, and the reply says «заморозка вернулась» **because the tool said so**. The paired negative case (no token held → `major_slip` → fix claims no refund) is what makes that meaningful rather than a fixed string.

T55.1 covers correction speech too («я ошибся, был трезвый», «поправь за вчера»), not just present-tense declarations — those are the utterances that actually reach `correctCheckIn`, and the verb choice still comes from `accepts`, not from the phrasing.

Prompt scope kept narrow deliberately: no Grace Token arithmetic, no fixability rules. One rule went beyond the ticket's list — «за другого участника не отмечаешь» — so it was added to `spec/agent.md`'s "Sobri may not" first, per the repo's spec-first rule; the turn context names exactly one member, and any other write would be a Check-in for someone who never asked. The ambiguity clause is worded as the *same* single question T54 already allows, not a second one.
