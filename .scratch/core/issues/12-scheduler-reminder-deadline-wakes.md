# T21 — Scheduler (Reminder / Deadline wakes)

Status: resolved

**Problem:** Core owns when Reminder and Deadline are due in chat TZ; each due event should wake a short Session.

**Done when:** Given "now" + chat settings, core detects due Reminder / due Deadline for the correct Day key; exposes a tick/scan API that returns wake intents; integrating with Session `getOrStart` is tested with a fake clock. No Telegram send inside scheduler.

**Depends on:** T11 ([02-chat-settings-durable-verbs.md](02-chat-settings-durable-verbs.md)), T13 ([04-day-identity-lifecycle.md](04-day-identity-lifecycle.md)), T16 (Deadline action) ([07-deadline-close-day-auto-slip.md](07-deadline-close-day-auto-slip.md)), T20 (Session wake) ([11-session-hub.md](11-session-hub.md))

**Spec / arch links:** [spec/daily-rhythm.md](../../../spec/daily-rhythm.md), [spec/session.md](../../../spec/session.md) (scheduler wakes Session), [architecture.md](../../../tech/architecture.md) (Scheduler), [ADR 0002](../../../docs/adr/0002-overnight-deadline-day-key.md)

**Out of scope:** OS cron; Reminder button labels posting; Day Summary narration; choosing webhook vs polling (telegram board)

**Tasks:**

- [x] **T21.1** Pure due-check: Reminder due? Deadline due? for one chat at instant `now`
- [x] **T21.2** Day key association for each due event (evening key rules)
- [x] **T21.3** Tick/scan across chats → list of wake intents `{ chatId, kind: reminder|deadline, dayKey }`
- [x] **T21.4** Reminder intent order (no Telegram I/O): resolve evening Day key → `ensureOpenDay` (T13) for that key → Session wake `reminder` via `getOrStart` with `{ kind: reminder, dayKey }`
- [x] **T21.5** Deadline intent order (no Telegram I/O): resolve evening Day key → **T16** `closeDayAtDeadline` → Session wake `deadline` via `getOrStart` with `{ kind: deadline, dayKey }` (dayKey available for T23 Summary facts); tests with fake clock / overnight Deadline

**Implementation note:** `packages/core/src/scheduler.ts`. Due-check is an exact `"HH:MM"` local-clock match — correct as long as the caller ticks at least once a minute; a missed/delayed poll silently skips that cycle (polling cadence is explicitly telegram board scope, not core's). `scanDueChats` (read-only, needed a new `listAllChatSettings` in `settings.ts`) is separate from `tick` (scan + apply Day-lifecycle effect + wake hub) so the pure detection step stays independently testable. `tick`'s per-intent loop is wrapped in try/catch — one chat's failure is logged and excluded from the returned intents rather than aborting the whole tick for every other due chat (fixed after `cavecrew-reviewer` flagged the unguarded loop as a 🔴). Also added a test for the `reminderTime === deadlineTime` edge case (allowed by settings validation) — surprising finding: equal times trip `computeDayKey`'s `crossesMidnight` branch, so the resolved Day key is *yesterday's* evening date, same as any overnight cycle.
