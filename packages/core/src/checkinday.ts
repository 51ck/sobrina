/**
 * Which Day a member's Check-in targets, and which verb that Day accepts
 * (T54.3, store-backed). See
 * .scratch/agent/issues/05-day-resolution-in-dialogue.md,
 * spec/daily-rhythm.md (Day resolution), ADR 0005.
 *
 * `dayresolution.ts` (T19) owns the pure four-branch **order** and takes
 * no store; `latefix.ts` (T17) owns the fixability **fence**. This module
 * is the store-backed composition of the two, plus the one thing the
 * agent would otherwise have to guess: whether the resolved Day accepts
 * an ordinary Check-in or only a late fix. It lives here rather than in
 * `tools.ts` so the Mastra bindings stay thin wrappers (their module doc
 * promises exactly that).
 *
 * ## Two levels of "fixable"
 *
 * - **Day level** feeds the T19 branch order (`explicitDayFixable`,
 *   `previousDayFixable`): is this Day open, or closed but still inside
 *   the ADR 0005 window? Unchanged T19 semantics — a member's own rows
 *   never change which Day the speech is *about*.
 * - **Member level** decides the verb: `correctCheckIn` needs an existing
 *   Check-in row for that member on that Day (it throws
 *   {@link import("./latefix.ts").CheckInNotFoundError} otherwise), and a
 *   closed Day rejects `recordCheckIn` outright. So a member with nothing
 *   recorded on a closed Day gets `accepts: "none"` — the honest answer,
 *   rather than a verb that always throws.
 */
import { getDay, type DayKey } from "./day.ts";
import { getCheckIn } from "./checkin.ts";
import { resolveDay } from "./dayresolution.ts";
import {
  isLateFixAllowed,
  LateFixFenceUnknownError,
} from "./latefix.ts";
import { computeDayKey, shiftDayKey } from "./day.ts";
import { getOrCreateChat } from "./settings.ts";
import type { Store } from "./store.ts";

/**
 * Which durable verb the resolved Day accepts for this member:
 *
 * - `record` — open (or not-yet-opened) Day: `recordCheckIn` (T14).
 * - `correct` — closed Day inside the ADR 0005 window, with a row to
 *   correct: `correctCheckIn` (T17).
 * - `none` — closed past the window, or nothing recorded for this member
 *   to correct: neither verb applies.
 */
export type DayWriteAccess = "record" | "correct" | "none";

export type ChatDayResolution =
  | { readonly unclear: true }
  | { readonly dayKey: DayKey; readonly accepts: DayWriteAccess };

type DayState = {
  /** Day row exists and is open — ordinary Check-in territory. */
  readonly open: boolean;
  /** Day row exists, is closed, and `now` is inside the late-fix window. */
  readonly lateFixOpen: boolean;
  /** Day row missing entirely — an early Check-in opens it. */
  readonly missing: boolean;
  readonly memberHasCheckIn: boolean;
};

/**
 * An unset `reminderTime` leaves the ADR 0005 fence uncomputable, which
 * {@link isLateFixAllowed} reports by throwing. The Day resolution tool's
 * contract is to always answer (asking a question at worst), so a chat
 * that never configured a Reminder reads as "not fixable" here instead of
 * failing the turn. The configuration gap still surfaces the moment
 * `correctCheckIn` is called for real.
 */
function lateFixOpenOrFalse(
  store: Store,
  chatId: string,
  dayKey: DayKey,
  now: Date,
): boolean {
  try {
    return isLateFixAllowed(store, chatId, dayKey, now);
  } catch (err: unknown) {
    if (err instanceof LateFixFenceUnknownError) return false;
    throw err;
  }
}

/** Read each Day's state at most once per resolution — the branch order and the verb choice ask about overlapping keys. */
function dayStateReader(
  store: Store,
  chatId: string,
  memberId: string,
  now: Date,
): (dayKey: DayKey) => DayState {
  const cache = new Map<DayKey, DayState>();
  return (dayKey) => {
    const cached = cache.get(dayKey);
    if (cached) return cached;

    const row = getDay(store, chatId, dayKey);
    const state: DayState = {
      open: row?.status === "open",
      lateFixOpen:
        row?.status === "closed" &&
        lateFixOpenOrFalse(store, chatId, dayKey, now),
      missing: row === null || row === undefined,
      memberHasCheckIn: getCheckIn(store, chatId, memberId, dayKey) != null,
    };
    cache.set(dayKey, state);
    return state;
  };
}

function accessFor(state: DayState): DayWriteAccess {
  if (state.missing || state.open) return "record";
  return state.lateFixOpen && state.memberHasCheckIn ? "correct" : "none";
}

/**
 * T54.3 — resolve the Day this member's Check-in targets and the verb it
 * accepts. "Previous Day" is the calendar day immediately before today's
 * resolved Day key; if it was never opened it is treated as absent rather
 * than fixable (T19's own branch 3 wording).
 */
export function resolveCheckInDay(
  store: Store,
  chatId: string,
  memberId: string,
  explicitDay?: DayKey,
  now: Date = new Date(),
): ChatDayResolution {
  const settings = getOrCreateChat(store, chatId);
  const readState = dayStateReader(store, chatId, memberId, now);

  const todayKey = computeDayKey(settings, now);
  const openDay = readState(todayKey).open ? todayKey : null;

  const previousKey = shiftDayKey(todayKey, -1);
  const previousState = readState(previousKey);
  const previousDay = previousState.missing ? null : previousKey;

  // Day-level fixability for the branch order: open counts (an ordinary
  // T14 record), closed-but-in-window counts (a T17 late fix). Whether
  // *this member* has a row to correct is the verb's question, not the
  // branch order's — see the module doc.
  const explicitState =
    explicitDay === undefined ? undefined : readState(explicitDay);
  const explicitDayFixable =
    explicitState === undefined
      ? undefined
      : explicitState.open || explicitState.lateFixOpen;

  const resolution = resolveDay({
    settings,
    now,
    explicitDay,
    explicitDayFixable,
    openDay,
    previousDay,
    previousDayFixable: previousState.lateFixOpen,
  });

  return resolution.unclear
    ? resolution
    : {
        dayKey: resolution.dayKey,
        accepts: accessFor(readState(resolution.dayKey)),
      };
}
