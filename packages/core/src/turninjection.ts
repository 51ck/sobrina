/**
 * Turn memory injection (T64). See
 * .scratch/memory/issues/03-turn-injection-budget.md, spec/memory.md
 * (Injection), ADR 0003 / ADR 0007 / ADR 0009.
 *
 * Assembles the memory slices that sit between turn policy and
 * `buildTurnContext` ids: Chat Profile → speaker Profile + roster →
 * Diary digest → Session history (T73). Empty slice → omit entirely.
 */
import { counter } from "./counter.ts";
import {
  formatRosterLine,
  listChatRoster,
} from "./memberidentity.ts";
import {
  getChatProfile,
  getMemberProfile,
  listRecentDiaryDays,
  type DiaryDay,
} from "./memory.ts";
import {
  CHAT_PROFILE_BUDGET_CHARS,
  DIGEST_BUDGET_CHARS,
  DIGEST_MAX_DAYS,
  MEMBER_PROFILE_BUDGET_CHARS,
  ROSTER_PER_MEMBER_BUDGET_CHARS,
  SESSION_HISTORY_BUDGET_CHARS,
} from "./memorybudget.ts";
import type { TranscriptEntry } from "./session.ts";
import type { SessionTurnKind } from "./sessionturn.ts";
import type { Store } from "./store.ts";

export type TurnMemoryInjectionInput = {
  readonly store: Store;
  readonly chatId: string;
  readonly memberId?: string;
  /** Chat's current Day key — digest window anchor; never wall clock. */
  readonly todayKey: string;
  readonly kind: SessionTurnKind;
  /** T73 ring snapshot, oldest-first. Optional. */
  readonly transcript?: readonly TranscriptEntry[];
  /** Current turn text — used to de-dupe the trailing inbound history line. */
  readonly turnText?: string;
};

/**
 * T64.2 — Days eligible for the digest: notes with `day_key <= todayKey`,
 * newest Day first, at most {@link DIGEST_MAX_DAYS}. Pure of wall clock.
 */
export function listDigestCandidateDays(
  store: Store,
  chatId: string,
  todayKey: string,
  maxDays: number = DIGEST_MAX_DAYS,
): DiaryDay[] {
  // Pull a little past the window so future-keyed rows (should not exist)
  // cannot starve the real recent Days after the todayKey filter.
  const recent = listRecentDiaryDays(store, chatId, maxDays + 7);
  return recent
    .filter((day) => day.dayKey <= todayKey)
    .slice(0, maxDays);
}

/**
 * T64.2 — one Day's notes joined in `seq` order (oldest-first). Dates
 * stay in the rendered text so Sobri can say *when*.
 */
export function formatDiaryDayBlock(day: DiaryDay): string {
  const notes = day.notes.map((n) => n.body).join("\n");
  return `## ${day.dayKey}\n${notes}`;
}

/**
 * T64.2 / T64.4 — derive the digest on read. Days newest→oldest in the
 * candidate list; rendered oldest→newest. Over budget drops whole oldest
 * Days (never a partial Day). Empty → empty string (caller omits).
 */
export function buildDiaryDigest(
  daysNewestFirst: readonly DiaryDay[],
  budgetChars: number = DIGEST_BUDGET_CHARS,
): string {
  if (daysNewestFirst.length === 0) return "";

  const keptNewestFirst: DiaryDay[] = [];
  const header = "Дневник (последние дни):\n";
  let used = header.length;

  for (const day of daysNewestFirst) {
    const block = formatDiaryDayBlock(day);
    const sep = keptNewestFirst.length === 0 ? 0 : 1; // "\n" between days
    if (used + sep + block.length > budgetChars && keptNewestFirst.length > 0) {
      break;
    }
    // A single Day larger than the remaining budget still ships whole —
    // never a partial Day (T64.4). First Day always kept.
    keptNewestFirst.push(day);
    used += sep + block.length;
  }

  const oldestFirst = keptNewestFirst.slice().reverse();
  return header + oldestFirst.map(formatDiaryDayBlock).join("\n");
}

function emitSliceCounter(fields: {
  readonly chatId: string;
  readonly kind: SessionTurnKind;
  readonly slice: string;
  readonly chars: number;
  readonly budget: number;
  readonly truncated: 0 | 1;
}): void {
  // T77.4 — sizes only; never Profile/Diary prose.
  counter("memory.injection.slice", fields);
  if (fields.truncated === 1) {
    // Keep the pre-T77 warn string so existing T64.4 tests still see it.
    console.warn(
      `memory.injection.truncated{slice=${fields.slice}} chars=${String(fields.chars)} budget=${String(fields.budget)}`,
    );
  }
}

function buildChatProfileBlock(
  store: Store,
  chatId: string,
  kind: SessionTurnKind,
): string | null {
  const profile = getChatProfile(store, chatId);
  if (profile === null || profile.body.trim() === "") return null;
  const truncated =
    profile.bodyChars > CHAT_PROFILE_BUDGET_CHARS ? 1 : 0;
  const block = `Профиль чата:\n${profile.body}`;
  emitSliceCounter({
    chatId,
    kind,
    slice: "chat_profile",
    chars: block.length,
    budget: CHAT_PROFILE_BUDGET_CHARS,
    truncated,
  });
  return block;
}

function buildSpeakerProfileBlock(
  store: Store,
  chatId: string,
  memberId: string | undefined,
  kind: SessionTurnKind,
): string | null {
  if (memberId === undefined) return null;
  const profile = getMemberProfile(store, memberId);
  if (profile === null || profile.body.trim() === "") return null;
  const truncated =
    profile.bodyChars > MEMBER_PROFILE_BUDGET_CHARS ? 1 : 0;
  const block = `Профиль участника (говорящий):\n${profile.body}`;
  emitSliceCounter({
    chatId,
    kind,
    slice: "member_profile",
    chars: block.length,
    budget: MEMBER_PROFILE_BUDGET_CHARS,
    truncated,
  });
  return block;
}

/**
 * T64.3 — roster for Checklist members other than the speaker. Full
 * Profiles of non-speakers never appear here — identity strip only.
 */
export function buildRosterBlock(
  store: Store,
  chatId: string,
  speakerMemberId: string | undefined,
  kind: SessionTurnKind = "message",
): string | null {
  const others = listChatRoster(store, chatId).filter(
    (entry) => entry.memberId !== speakerMemberId,
  );
  if (others.length === 0) return null;

  const softBudget = others.length * ROSTER_PER_MEMBER_BUDGET_CHARS;
  const lines = others.map((entry) => `- ${formatRosterLine(entry)}`);
  const body = lines.join("\n");
  const block = `Участники Чек-листа:\n${body}`;
  emitSliceCounter({
    chatId,
    kind,
    slice: "roster",
    chars: block.length,
    budget: softBudget,
    truncated: body.length > softBudget ? 1 : 0,
  });
  return block;
}

function formatTranscriptLine(entry: TranscriptEntry): string {
  if (entry.role === "sobri") {
    return `Sobri: ${entry.text}`;
  }
  const who = entry.memberId ?? "участник";
  return `${who}: ${entry.text}`;
}

/**
 * T64.3 — Session history from T73's ring. Drops the trailing inbound
 * line when it matches this turn's member speech (that line is also the
 * `generate()` user turn — no double inject).
 */
export function buildSessionHistoryBlock(
  transcript: readonly TranscriptEntry[],
  opts: {
    readonly memberId?: string;
    readonly text?: string;
    readonly budgetChars?: number;
  } = {},
): string | null {
  const budget = opts.budgetChars ?? SESSION_HISTORY_BUDGET_CHARS;
  let entries = transcript;
  if (entries.length === 0) return null;

  const last = entries[entries.length - 1];
  if (
    last !== undefined &&
    last.role === "member" &&
    opts.text !== undefined &&
    last.text === opts.text &&
    last.memberId === opts.memberId
  ) {
    entries = entries.slice(0, -1);
  }
  if (entries.length === 0) return null;

  // Prefer newest lines when over budget: drop whole oldest lines.
  let start = 0;
  let total = 0;
  const rendered = entries.map(formatTranscriptLine);
  for (let i = rendered.length - 1; i >= 0; i--) {
    const line = rendered[i]!;
    const sep = total === 0 ? 0 : 1;
    if (total + sep + line.length > budget && total > 0) {
      start = i + 1;
      break;
    }
    total += sep + line.length;
    start = i;
  }

  const body = rendered.slice(start).join("\n");
  if (body.trim() === "") return null;
  return `Недавний разговор:\n${body}`;
}

function includesDiary(kind: SessionTurnKind): boolean {
  return kind !== "reminder" && kind !== "deadline";
}

/**
 * T64 — memory blocks for one turn, in prefix-cache order (least volatile
 * first). Empty slices omitted. Reminder / Deadline: no digest / Diary.
 */
export function buildTurnMemoryInjection(
  input: TurnMemoryInjectionInput,
): string[] {
  const blocks: string[] = [];
  const { chatId, kind } = input;

  const chatProfile = buildChatProfileBlock(input.store, chatId, kind);
  if (chatProfile !== null) blocks.push(chatProfile);

  const speaker = buildSpeakerProfileBlock(
    input.store,
    chatId,
    input.memberId,
    kind,
  );
  if (speaker !== null) blocks.push(speaker);

  const roster = buildRosterBlock(
    input.store,
    chatId,
    input.memberId,
    kind,
  );
  if (roster !== null) blocks.push(roster);

  if (includesDiary(kind)) {
    const days = listDigestCandidateDays(
      input.store,
      chatId,
      input.todayKey,
    );
    const digest = buildDiaryDigest(days);
    if (digest !== "") {
      emitSliceCounter({
        chatId,
        kind,
        slice: "digest",
        chars: digest.length,
        budget: DIGEST_BUDGET_CHARS,
        truncated: 0,
      });
      blocks.push(digest);
    }
  }

  if (input.transcript !== undefined && input.transcript.length > 0) {
    const history = buildSessionHistoryBlock(input.transcript, {
      memberId: input.memberId,
      text: input.turnText,
    });
    if (history !== null) {
      emitSliceCounter({
        chatId,
        kind,
        slice: "session_history",
        chars: history.length,
        budget: SESSION_HISTORY_BUDGET_CHARS,
        truncated: 0,
      });
      blocks.push(history);
    }
  }

  return blocks;
}
