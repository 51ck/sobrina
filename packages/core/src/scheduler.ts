/**
 * Scheduler — Reminder / Deadline due evaluation (T21). See
 * .scratch/core/issues/12-scheduler-reminder-deadline-wakes.md,
 * spec/daily-rhythm.md, spec/session.md (scheduler wakes Session),
 * ADR 0002 (evening Day key).
 *
 * Pure due-check + Day key association (T21.1/T21.2), a store-backed
 * scan across chats (T21.3), and {@link tick} — the production
 * entrypoint the telegram board's process loop calls (T41.1) — which
 * applies each due intent's Day-lifecycle side effect (`ensureOpenDay`
 * for Reminder, `closeDayAtDeadline` for Deadline) and wakes the
 * Session hub, then returns the same intents so the caller knows what
 * to post. No Telegram I/O anywhere in this module.
 *
 * Due-check is an exact `"HH:MM"` match against the chat's local clock
 * at `now` — correct as long as the caller ticks at least once a
 * minute (a missed/delayed tick skipping the exact minute is a polling
 * cadence concern, explicitly telegram board scope, not core's).
 */
import { closeDayAtDeadline } from "./deadline.ts";
import { computeDayKey, ensureOpenDay, localDateAndClock } from "./day.ts";
import type { DayKey } from "./day.ts";
import type { SessionHub } from "./session.ts";
import { listAllChatSettings, type ChatSettings } from "./settings.ts";
import type { Store } from "./store.ts";

export type WakeKind = "reminder" | "deadline";

export type WakeIntent = {
  readonly chatId: string;
  readonly kind: WakeKind;
  readonly dayKey: DayKey;
};

/** T21.1 — is Reminder due for `settings` at instant `now`? Pure, no store access. */
export function isReminderDue(settings: ChatSettings, now: Date): boolean {
  if (settings.reminderTime === null) return false;
  return (
    localDateAndClock(settings.timezone, now).clock === settings.reminderTime
  );
}

/** T21.1 — is Deadline due for `settings` at instant `now`? Pure, no store access. */
export function isDeadlineDue(settings: ChatSettings, now: Date): boolean {
  if (settings.deadlineTime === null) return false;
  return (
    localDateAndClock(settings.timezone, now).clock === settings.deadlineTime
  );
}

/**
 * T21.2 — due-check + evening Day key association for one chat at
 * instant `now` (ADR 0002, via {@link computeDayKey}). Pure.
 */
export function dueIntentsForChat(
  chatId: string,
  settings: ChatSettings,
  now: Date,
): WakeIntent[] {
  const dayKey = computeDayKey(settings, now);
  const intents: WakeIntent[] = [];
  if (isReminderDue(settings, now)) {
    intents.push({ chatId, kind: "reminder", dayKey });
  }
  if (isDeadlineDue(settings, now)) {
    intents.push({ chatId, kind: "deadline", dayKey });
  }
  return intents;
}

/**
 * T21.3 — scan every chat for due wake intents at instant `now`.
 * Read-only (chat settings); no side effects, no Session wake. Use
 * {@link tick} to both scan and act.
 */
export function scanDueChats(
  store: Store,
  now: Date = new Date(),
): WakeIntent[] {
  return listAllChatSettings(store).flatMap((settings) =>
    dueIntentsForChat(settings.chatId, settings, now),
  );
}

/**
 * T21.4/T21.5 — scan, then for each due intent apply its Day-lifecycle
 * order and wake the Session hub:
 *
 * - `reminder`: resolve evening Day key (already done by {@link
 *   dueIntentsForChat}) → `ensureOpenDay` → `hub.getOrStart`.
 * - `deadline`: resolve evening Day key → **T16** `closeDayAtDeadline`
 *   → `hub.getOrStart`.
 *
 * Returns the intents that actually processed successfully, so the
 * caller (telegram board T41) knows what to post — Reminder / Day
 * Summary I/O is entirely its job; this function never sends anything.
 * One chat's failure never aborts the tick for every other due chat in
 * the same call — it is logged and excluded from the returned list
 * (the caller must never post for a Day-lifecycle effect that didn't
 * actually apply).
 */
export function tick(
  store: Store,
  hub: SessionHub,
  now: Date = new Date(),
): WakeIntent[] {
  const intents = scanDueChats(store, now);
  const processed: WakeIntent[] = [];
  for (const intent of intents) {
    try {
      if (intent.kind === "reminder") {
        ensureOpenDay(store, intent.chatId, intent.dayKey);
      } else {
        closeDayAtDeadline(store, intent.chatId, intent.dayKey);
      }
      hub.getOrStart(intent.chatId);
      processed.push(intent);
    } catch (error) {
      console.error(
        `scheduler.tick: failed to process ${intent.kind} for chat ${intent.chatId} / Day ${intent.dayKey}`,
        error,
      );
    }
  }
  return processed;
}
