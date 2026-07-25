# T56 — Reminder voice + askWithOptions defaults

Status: resolved

**Problem:** Reminder Session wake needs short human Reminder copy and default buttons Красавчик / Оступился unless special chrome is truly needed.

**Done when:** Reminder text + default buttons come from the **core Reminder Session turn** — `runTurn` with `kind: reminder` — using **core default labels** Красавчик / Оступился; special labels only when prompt policy allows "truly needed"; caption max via core T22/T24. No Antistreak in Reminder. **Telegram T35 only posts** that turn result (minimal stub allowed **until T56**).

**Depends on:** T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md)), core T22, T24 ([../core/issues/13-askwithoptions-core.md](../../core/issues/13-askwithoptions-core.md), [../core/issues/15-mastra-tool-bindings.md](../../core/issues/15-mastra-tool-bindings.md)); telegram T35 posts the result ([../telegram/issues/06-reminder-delivery.md](../../telegram/issues/06-reminder-delivery.md))

**Spec / arch links:** [CONTEXT.md](../../../CONTEXT.md) (askWithOptions), [spec/daily-rhythm.md](../../../spec/daily-rhythm.md), [spec/agent.md](../../../spec/agent.md), [spec/character.md](../../../spec/character.md)

**Out of scope:** Telegram keyboard render / authoring Reminder product copy in the adapter after T56; mid-evening nudge beat

**Tasks:**

- [x] **T56.1** Core Reminder Session turn: `runTurn(..., { kind: reminder })` produces Reminder text + default askWithOptions (telegram only posts)
- [x] **T56.2** Default askWithOptions labels from core constants (Красавчик / Оступился)
- [x] **T56.3** Prompt: prefer defaults; special chrome rare and justified
- [x] **T56.4** Prompt: Reminder must not lead with Antistreak or shame silence
- [x] **T56.5** Smoke: Reminder turn result includes both default options

**Implementation note:** core `runTurn` gained the Reminder branch plus `reminderDefaultOptions` / `reminderFallbackTurn` / `buildReminderTurnInput` (`packages/core/src/sessionturn.ts`), `REMINDER_VOICE_POLICY` + kind-aware `buildTurnPolicy` (`turnpolicy.ts`), and `postReminder` now only posts what core handed it (`packages/telegram/src/reminder.ts`). Tests: `packages/core/src/reminderturn.test.ts`, `packages/telegram/src/reminder.test.ts`, `packages/telegram/src/scheduler.test.ts`.

**T56.2 is enforced, not requested.** `runTurn` attaches the core default options to any `kind: "reminder"` result that came back without them, so the labels do not depend on the model cooperating with the prompt. An agent that *did* supply its own chrome keeps it (T56.3's "truly needed" case) — but re-validated through core T22 `createAskWithOptions`, since an agent-built request is just an object literal to TypeScript and the caption max is only really enforced by that call. Non-Reminder turns get nothing attached. (`postReminder` still tolerates a turn with no options rather than throwing: it renders what the turn carried, and the guarantee lives in `runTurn`.)

**Two contract corrections were required to make this real:**

1. `TurnResult.askWithOptions` was typed `AskWithOptionsResult` — the inbound answer to a tap, not the outbound question — so no adapter could have rendered a Reminder's buttons from a turn result. It is now `AskWithOptionsRequest`, which is what `toInlineKeyboard` consumes. Noted on [T52's ticket](03-session-turn-loop-tools.md) as its T52.4 follow-up.
2. `SessionTurnKind` had one `"scheduler"` kind for both wakes. Reminder and Deadline turns need different policy and different outbound shapes, so it is now `"message" | "callback" | "reminder" | "deadline"` and `buildTurnPolicy(kind)` returns the block list for that kind: a Reminder turn gets tool authority + Reminder voice, and **not** the Check-in/Day-resolution rules (nobody has spoken yet, so there is no intent to map), while a conversational turn is never told how to write Reminder copy.

**Telegram T35's stub is deleted.** `postReminder(sender, intent, registry, turn)` posts `turn.text` + `turn.askWithOptions` and authors nothing. The whole turn — agent, policy, the wake's own input («Сработало Напоминание за День …»), the options — is core's: `createReminderTurnRunner({ store, hub, model })` returns the runner, and `main.ts` just hands it to the scheduler loop, which keeps the adapter on I/O only per architecture.md.

`MODEL_ID` is **required** to boot the bot (core `loadAgentModelId`, unchanged env semantics): after this ticket the Reminder is a Character-voiced Session turn, and booting without a model would post voiceless Reminders indefinitely — worse than failing fast. `REMINDER_FALLBACK_TEXT` therefore is not a normal path: it covers the turn *failing* (model error, or an over-long custom label rejected by T22). `runSchedulerTick` catches that specific failure and posts the fallback, because the wake is already marked fired by then and an unhandled throw would mean no Reminder at all in that chat for that Day (tested). A failing `sendMessage` is deliberately **not** caught — that is the outbound path's own concern.

`SessionTurnKind`'s new `"deadline"` gets tool authority only for now, explicitly **not** the Check-in dialogue rules (a Day that just closed must not invite records); T57 fills that branch in. The Reminder block likewise tells the agent to write nothing on that turn, since it keeps the full T24 tool list but no Day-resolution rules.

T56.5 asserts the default options come out of a real `runTurn` for all three cases (no chrome supplied → defaults; special chrome supplied → preserved; message turn → nothing), and the telegram tests assert the posted text/labels are the turn's, with the fallback text asserted against the core constant rather than a copy of the string.
