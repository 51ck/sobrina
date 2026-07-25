/**
 * Day Summary fact bundle (T23). See
 * .scratch/core/issues/14-day-summary-fact-bundle.md,
 * spec/daily-rhythm.md (Day Summary), spec/stats.md (Voice),
 * CONTEXT.md (Day Summary).
 *
 * After Deadline, product needs Summary facts (heroes/support/quiet)
 * — this module supplies the data only, never prose (agent board T57
 * narrates it). Deliberately **omits** any Antistreak field: Summary
 * must never lead with the Antistreak scoreboard (spec/stats.md), and
 * the cleanest way to guarantee that is to not put it in the bundle
 * Summary reads from at all.
 */
import { getCheckIn } from "./checkin.ts";
import { listChecklist } from "./checklist.ts";
import type { DayKey } from "./day.ts";
import type { Store } from "./store.ts";

export type DaySummaryFacts = {
  readonly chatId: string;
  readonly dayKey: DayKey;
  readonly soberMemberIds: readonly string[];
  readonly slipMemberIds: readonly string[];
  readonly checklistEmpty: boolean;
  /**
   * Soft-line signal (T23.2): true when the Checklist is non-empty but
   * nobody was sober that Day. Deliberately the natural zero-sober
   * boundary, not a chosen numeric "few sobers" threshold — spec/
   * daily-rhythm.md explicitly rules out inventing one. Narration
   * decisions about what "soft line" text to use stay with the agent.
   */
  readonly quiet: boolean;
};

function requireChatId(chatId: string): string {
  const trimmed = chatId.trim();
  if (!trimmed) {
    throw new Error("chatId must be non-empty");
  }
  return trimmed;
}

function requireDayKey(dayKey: DayKey): DayKey {
  const trimmed = dayKey.trim();
  if (!trimmed) {
    throw new Error("dayKey must be non-empty");
  }
  return trimmed;
}

/**
 * T23.1 — Day Summary facts for `dayKey`: partitions active Checklist
 * members into sober / slip (both `minor_slip` and `major_slip` count
 * as slip here — Summary doesn't need to distinguish shielded from
 * unshielded, that distinction is full-stats/Antistreak territory,
 * deliberately excluded). A member with no Check-in row for the Day
 * (should not normally happen once Deadline has auto-slipped everyone
 * silent, T16) appears in neither list rather than being guessed into
 * one.
 */
export function daySummaryFacts(
  store: Store,
  chatId: string,
  dayKey: DayKey,
): DaySummaryFacts {
  const chat = requireChatId(chatId);
  const key = requireDayKey(dayKey);
  const members = listChecklist(store, chat);

  const soberMemberIds: string[] = [];
  const slipMemberIds: string[] = [];
  for (const member of members) {
    const checkIn = getCheckIn(store, chat, member.memberId, key);
    if (checkIn?.status === "sober") {
      soberMemberIds.push(member.memberId);
    } else if (checkIn) {
      slipMemberIds.push(member.memberId);
    }
  }

  const checklistEmpty = members.length === 0;
  return {
    chatId: chat,
    dayKey: key,
    soberMemberIds,
    slipMemberIds,
    checklistEmpty,
    quiet: !checklistEmpty && soberMemberIds.length === 0,
  };
}

const EMPTY_CHECKLIST_SUMMARY = "Сегодня в Чек-листе никого не было.";
const QUIET_DAY_SUMMARY = "Тихий день — трезвых отметок не было.";

/**
 * T57 — plain factual Summary for the one case a channel has nothing
 * better to post: the Summary turn itself failed. Moved here from
 * `@sobri/telegram` when T57 made Summary voice the agent's job, so the
 * adapter authors no Summary copy at all (same move T56 made for the
 * Reminder). Counts only — never names who slipped, never an Antistreak
 * line, and the quiet Day still gets a soft line rather than silence.
 */
export function formatDaySummaryFallback(facts: DaySummaryFacts): string {
  if (facts.checklistEmpty) return EMPTY_CHECKLIST_SUMMARY;
  if (facts.quiet) return QUIET_DAY_SUMMARY;
  return [
    `Трезвые: ${facts.soberMemberIds.length}`,
    `Оступились: ${facts.slipMemberIds.length}`,
  ].join("\n");
}
