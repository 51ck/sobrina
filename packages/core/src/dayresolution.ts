/**
 * Day resolution helper (T19). See
 * .scratch/core/issues/10-day-resolution-helper.md,
 * spec/daily-rhythm.md (Day resolution), CONTEXT.md (Day resolution).
 *
 * Deterministic order for which Day a Check-in targets, so the agent
 * asks a clarifying question only when this helper cannot decide:
 *
 * 1. Explicit day named in speech, if still fixable — else **unclear**
 *    (the member pointed at a specific Day that can no longer be
 *    corrected; guessing a different Day would be wrong, so this is the
 *    one branch that asks rather than falling through).
 * 2. Else the currently open Day.
 * 3. Else the previous Day, if still within its late-fix period.
 * 4. Else the current/upcoming calendar Day (an early Check-in before
 *    today's Reminder has fired).
 *
 * Pure — no store access. Callers supply `openDay` and
 * `previousDay`/`previousDayFixable` (which require a store read, e.g.
 * {@link import("./day.ts").getDay} and
 * {@link import("./latefix.ts").isLateFixAllowed}) as plain values;
 * this helper only implements the ordering, not the lookups. No LLM
 * inside — natural-language day parsing is the caller's job (spec/
 * daily-rhythm.md, tech scope note).
 */
import { computeDayKey, type DayKey, type DayKeySettings } from "./day.ts";

export type DayResolutionInput = {
  readonly settings: DayKeySettings;
  readonly now?: Date;
  /** Structured explicit Day key from speech, if the caller identified one. */
  readonly explicitDay?: DayKey;
  /** Whether `explicitDay` is still within its late-fix period. Ignored if `explicitDay` is absent. */
  readonly explicitDayFixable?: boolean;
  /** The chat's currently open Day, or `null`/absent if none. */
  readonly openDay?: DayKey | null;
  /** The previous Day candidate, or `null`/absent if none. */
  readonly previousDay?: DayKey | null;
  /** Whether `previousDay` is still within its late-fix period. Ignored if `previousDay` is absent. */
  readonly previousDayFixable?: boolean;
};

export type DayResolutionResult =
  | { readonly dayKey: DayKey; readonly unclear?: false }
  | { readonly unclear: true };

/** Resolve which Day a Check-in targets (T19.2), per the order above. */
export function resolveDay(input: DayResolutionInput): DayResolutionResult {
  if (input.explicitDay !== undefined) {
    return input.explicitDayFixable
      ? { dayKey: input.explicitDay }
      : { unclear: true };
  }
  if (input.openDay) {
    return { dayKey: input.openDay };
  }
  if (input.previousDay && input.previousDayFixable) {
    return { dayKey: input.previousDay };
  }
  return { dayKey: computeDayKey(input.settings, input.now ?? new Date()) };
}
