/**
 * Streak and full stats, derived on read (T18). See
 * .scratch/core/issues/09-streak-and-full-stats.md, spec/stats.md,
 * CONTEXT.md (Streak, Antistreak, Longest Streak, Full stats).
 *
 * Streak / Antistreak / Longest are never stored — always walked fresh
 * from `check_ins` history so they cannot drift from the ledger.
 * `minor_slip` is non-counting and non-breaking for Streak (a shielded
 * slip does not wipe sober progress, spec/stats.md); `major_slip`
 * breaks it. Antistreak counts both slip classes as consecutive
 * non-sober Days.
 */
import type { CheckInStatus } from "./checkin.ts";
import { hasGraceToken } from "./grace.ts";
import type { Store } from "./store.ts";

function requireChatId(chatId: string): string {
  const trimmed = chatId.trim();
  if (!trimmed) {
    throw new Error("chatId must be non-empty");
  }
  return trimmed;
}

function requireMemberId(memberId: string): string {
  const trimmed = memberId.trim();
  if (!trimmed) {
    throw new Error("memberId must be non-empty");
  }
  return trimmed;
}

/**
 * Current sober Streak (T18.1): walk `history` (oldest → newest) from
 * the end backwards. `sober` increments; `minor_slip` is skipped
 * (shielded — non-counting, non-breaking); `major_slip` stops the walk
 * (breaks Streak). Pure — no store access.
 */
export function computeStreak(history: readonly CheckInStatus[]): number {
  let streak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const status = history[i];
    if (status === "major_slip") break;
    if (status === "sober") streak++;
  }
  return streak;
}

/**
 * Antistreak (T18.2): consecutive slip Days (`minor_slip` or
 * `major_slip`) walking `history` from the end backwards, stopped by
 * the first `sober` Day. Pure — no store access.
 */
export function computeAntistreak(history: readonly CheckInStatus[]): number {
  let antistreak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i] === "sober") break;
    antistreak++;
  }
  return antistreak;
}

/**
 * All-time best sober Streak (T18.3): same walk rule as {@link
 * computeStreak} — `major_slip` resets the running count, `minor_slip`
 * is a no-op, `sober` increments — but scanned forward over the full
 * `history`, tracking the running maximum instead of only the tail.
 * Pure — no store access.
 */
export function computeLongestStreak(
  history: readonly CheckInStatus[],
): number {
  let longest = 0;
  let running = 0;
  for (const status of history) {
    if (status === "major_slip") {
      running = 0;
    } else if (status === "sober") {
      running++;
      if (running > longest) longest = running;
    }
  }
  return longest;
}

export type FullStats = {
  readonly chatId: string;
  readonly memberId: string;
  readonly streak: number;
  readonly antistreak: number;
  readonly longestStreak: number;
  readonly hasGraceToken: boolean;
  readonly totalSoberDays: number;
  readonly totalDays: number;
};

function readStatusHistory(
  store: Store,
  chatId: string,
  memberId: string,
): CheckInStatus[] {
  const rows = store.db
    .query(
      "SELECT status FROM check_ins WHERE chat_id = ? AND member_id = ? ORDER BY day_key ASC",
    )
    .all(chatId, memberId) as { status: CheckInStatus }[];
  return rows.map((row) => row.status);
}

/**
 * Store-backed convenience over {@link computeStreak} (T26) — reads
 * `check_ins` history fresh via the same query {@link fullStats} uses.
 * Added for `checkin.ts`'s Grace Token earn call: `recordCheckIn` needs
 * the member's real sober Streak right after a sober write, and
 * reimplementing this module's history query there would duplicate it.
 */
export function currentStreak(
  store: Store,
  chatId: string,
  memberId: string,
): number {
  const chat = requireChatId(chatId);
  const member = requireMemberId(memberId);
  return computeStreak(readStatusHistory(store, chat, member));
}

/**
 * Full stats bundle (T18.4) for one Checklist member: Streak,
 * Antistreak, Longest Streak, Grace Token presence, and minimal totals
 * (total sober Days / total Check-in Days — spec/stats.md leaves totals
 * detail open; this is the minimal documented set). Reads `check_ins`
 * fresh on every call — no cached/stored streak.
 */
export function fullStats(
  store: Store,
  chatId: string,
  memberId: string,
): FullStats {
  const chat = requireChatId(chatId);
  const member = requireMemberId(memberId);
  const history = readStatusHistory(store, chat, member);
  return {
    chatId: chat,
    memberId: member,
    streak: computeStreak(history),
    antistreak: computeAntistreak(history),
    longestStreak: computeLongestStreak(history),
    hasGraceToken: hasGraceToken(store, chat, member),
    totalSoberDays: history.filter((status) => status === "sober").length,
    totalDays: history.length,
  };
}
