# T27 — `correctCheckIn` does not report the refund it performed

Status: needs-triage

**Problem:** `correctCheckIn` (T17.2) refunds a spent Grace Token when correcting to `sober`, but its return value cannot show it: `writeSober` clears `spent_grace_token` before reading the row back, so the returned `CheckIn` looks identical whether a token came back or not. Callers that need to say «заморозка вернулась» have to read the pre-correction row themselves.

Agent T55 works around this in the T24 `correct-check-in` tool binding: before calling the verb it reads the existing Check-in row **and** whether a token is already held (`refundGraceToken` is cap-1, so a re-earned token means nothing came "back"), then derives `graceTokenRefunded`. Those reads are **outside** the verb's transaction. They are safe only because nothing awaits between them and the verb and `bun:sqlite` is synchronous — **not** because of the Session mutex: `packages/telegram/src/buttoncheckin.ts` calls `correctCheckIn` directly, outside `SessionHub.runTurn`, so a second writer to that row already exists. Any future async step inserted into that tool's body silently breaks the guarantee.

**Done when:** `correctCheckIn` reports the refund from inside its own transaction — e.g. returning `{ checkIn, graceTokenRefunded }` — and the T24 tool binding drops its pre-read; existing callers updated (`packages/telegram/src/buttoncheckin.ts` ignores the value today); tests cover refund and no-refund corrections.

**Spec / arch links:** [spec/stats.md](../../../spec/stats.md) (Late fix to sober → refund token), [ADR 0005](../../../docs/adr/0005-late-fix-until-next-reminder.md), [core T17](08-late-fix-until-next-reminder.md), [core T24](15-mastra-tool-bindings.md), [agent T55](../../agent/issues/06-conversational-check-in.md)

**Out of scope:** Changing refund rules; the same question for `recordCheckIn` (its returned row already shows `spentGraceToken` for a slip)
