/**
 * Button Check-in -> core verbs (T36). See
 * .scratch/telegram/issues/07-button-check-in-core-verbs.md,
 * spec/checklist.md (button = join + record).
 *
 * Sober/slip button tap -> `joinAndRecordCheckIn` (core T14/T12) while
 * the Day is open. Once Deadline has closed it, switches to
 * `correctCheckIn` (core T17) **only** — `recordCheckIn` is never
 * retried on a closed Day (T36.3). Core decides accept/reject for the
 * late-fix window; this module only relays the outcome, never invents
 * one.
 */
import {
  joinAndRecordCheckIn,
  correctCheckIn,
  computeDayKey,
  DayClosedError,
  LateFixNotAllowedError,
  CheckInNotFoundError,
  LateFixFenceUnknownError,
  REMINDER_SOBER_OPTION_ID,
  REMINDER_SLIP_OPTION_ID,
  type CheckInIntent,
  type Store,
} from "@sobri/core";
import { ensureChat, toChatId, toMemberId } from "./identity.ts";

const LATE_FIX_REJECTED_REPLY =
  "Не получилось: время для исправления уже вышло.";
const LATE_FIX_OK_REPLY = "Поправлено (поздно, но успел).";

/** T36.1 — default Reminder buttons -> Check-in intent; `undefined` for anything else. */
export function optionIdToCheckInIntent(
  optionId: string,
): CheckInIntent | undefined {
  if (optionId === REMINDER_SOBER_OPTION_ID) return "sober";
  if (optionId === REMINDER_SLIP_OPTION_ID) return "slip";
  return undefined;
}

export type ButtonCheckInResult = {
  readonly reply: string | null;
  /** T42.1 — true for a recorded Check-in (open-Day or late-fixed); false only on core rejection. */
  readonly ok: boolean;
};

/**
 * T36.2/T36.3 — record via bridged ids + the chat's current Day key.
 * Returns `null` reply on the normal (open-Day) path — no chat
 * narration needed for an ordinary Check-in.
 */
export function handleButtonCheckIn(
  store: Store,
  params: {
    readonly telegramChatId: number;
    readonly telegramUserId: number;
    readonly intent: CheckInIntent;
    readonly now?: Date;
  },
): ButtonCheckInResult {
  const chatId = toChatId(params.telegramChatId);
  const memberId = toMemberId(params.telegramUserId);
  const settings = ensureChat(store, params.telegramChatId);
  const dayKey = computeDayKey(settings, params.now);

  try {
    joinAndRecordCheckIn(store, chatId, memberId, dayKey, params.intent);
    return { reply: null, ok: true };
  } catch (err) {
    if (!(err instanceof DayClosedError)) throw err;
    try {
      correctCheckIn(store, chatId, memberId, dayKey, params.intent, params.now);
      return { reply: LATE_FIX_OK_REPLY, ok: true };
    } catch (fixErr) {
      if (
        fixErr instanceof LateFixNotAllowedError ||
        fixErr instanceof CheckInNotFoundError ||
        fixErr instanceof LateFixFenceUnknownError
      ) {
        return { reply: LATE_FIX_REJECTED_REPLY, ok: false };
      }
      throw fixErr;
    }
  }
}
