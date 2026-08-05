/**
 * Forget-path removal (T76). See
 * .scratch/memory/issues/09-forget-path.md, spec/memory.md (Forgetting).
 *
 * Writer emits `forgetQueries`; this module removes matching material
 * from the Member Profile and Diary using T65's matcher. Nothing about
 * the request is recorded — no tombstone, no forbidden-topic line.
 */
import {
  getMemberProfile,
  listRecentDiaryDays,
  readDiaryDay,
  type DiaryNote,
} from "./memory.ts";
import {
  diaryBodyMatchesQuery,
  tokenizeRecallQuery,
} from "./memoryrecall.ts";
import type { Store } from "./store.ts";

/**
 * How many recent Days (including today) the targeted pass may touch.
 * Older material ages out of digest/recall naturally; forget is bounded.
 */
export const FORGET_MAX_DAYS = 14;

/** Cap on Diary notes rewritten/dropped in one forget pass. */
export const FORGET_MAX_NOTES = 40;

export type ForgetApplyResult = {
  readonly profileStripped: boolean;
  readonly notesRemoved: number;
  readonly notesRewritten: number;
  readonly daysTouched: number;
};

/**
 * Drop lines (and blank-separated blocks) that match any forget query.
 * Empty result means the whole Profile body should clear.
 */
export function stripMatchingProse(
  body: string,
  queries: readonly string[],
): string {
  if (!body.trim() || queries.length === 0) return body;
  const active = queries.filter((q) => tokenizeRecallQuery(q).length > 0);
  if (active.length === 0) return body;

  const lines = body.split("\n");
  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    return !active.some((q) => diaryBodyMatchesQuery(trimmed, q));
  });
  // Collapse runs of blank lines left by removals.
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function noteMatchesAny(
  body: string,
  queries: readonly string[],
): boolean {
  return queries.some((q) => diaryBodyMatchesQuery(body, q));
}

/**
 * Strip matching spans from a note body by dropping matching lines.
 * Returns `null` when nothing remains (caller should delete the note).
 */
export function stripMatchingNoteBody(
  body: string,
  queries: readonly string[],
): string | null {
  const stripped = stripMatchingProse(body, queries);
  return stripped.length === 0 ? null : stripped;
}

/**
 * T76.2 / T76.3 — apply forget queries inside an open memory lock.
 * Does not write any record of the request.
 */
export function applyForgetQueriesUnlocked(
  store: Store,
  chatId: string,
  memberId: string | null,
  queries: readonly string[],
  writeMemberProfile: (
    store: Store,
    memberId: string,
    body: string,
    source: string,
  ) => void,
  replaceDiaryDay: (
    store: Store,
    chatId: string,
    dayKey: string,
    notes: readonly { readonly body: string; readonly source: string }[],
  ) => void,
  source: string,
): ForgetApplyResult {
  const active = queries
    .map((q) => q.trim())
    .filter((q) => q.length > 0 && tokenizeRecallQuery(q).length > 0);
  if (active.length === 0) {
    return {
      profileStripped: false,
      notesRemoved: 0,
      notesRewritten: 0,
      daysTouched: 0,
    };
  }

  let profileStripped = false;
  if (memberId !== null) {
    const profile = getMemberProfile(store, memberId);
    if (profile !== null && profile.body.trim() !== "") {
      const next = stripMatchingProse(profile.body, active);
      if (next !== profile.body.trim()) {
        writeMemberProfile(store, memberId, next, source);
        profileStripped = true;
      }
    }
  }

  let notesRemoved = 0;
  let notesRewritten = 0;
  let daysTouched = 0;
  let notesBudget = FORGET_MAX_NOTES;

  const days = listRecentDiaryDays(store, chatId, FORGET_MAX_DAYS);
  for (const day of days) {
    if (notesBudget <= 0) break;
    const original = readDiaryDay(store, chatId, day.dayKey);
    if (original.length === 0) continue;

    const nextNotes: { body: string; source: string }[] = [];
    let dayChanged = false;
    for (const note of original) {
      const noteSource = note.source ?? source;
      if (notesBudget <= 0) {
        nextNotes.push({ body: note.body, source: noteSource });
        continue;
      }
      if (!noteMatchesAny(note.body, active)) {
        nextNotes.push({ body: note.body, source: noteSource });
        continue;
      }
      notesBudget -= 1;
      const stripped = stripMatchingNoteBody(note.body, active);
      dayChanged = true;
      if (stripped === null) {
        notesRemoved += 1;
      } else if (stripped !== note.body) {
        notesRewritten += 1;
        nextNotes.push({ body: stripped, source: noteSource });
      } else {
        // Matched but strip left body unchanged — drop the note entirely
        // so the material cannot linger as a whole-note hit.
        notesRemoved += 1;
      }
    }

    if (dayChanged) {
      daysTouched += 1;
      replaceDiaryDay(store, chatId, day.dayKey, nextNotes);
    }
  }

  return {
    profileStripped,
    notesRemoved,
    notesRewritten,
    daysTouched,
  };
}

/** True when a stored body looks like a tombstone of the forget request. */
export function looksLikeForgetArtifact(text: string): boolean {
  const n = text.toLowerCase().replaceAll("ё", "е");
  return (
    n.includes("не вспоминать") ||
    n.includes("не писать про") ||
    n.includes("запретн") ||
    n.includes("forgotten:") ||
    n.includes("забудь это") ||
    n.includes("удалить из памят") ||
    n.includes("удалила из") ||
    n.includes("удалил из")
  );
}

/** Scan Profile + recent Diary for forget-request artifacts (T76.5). */
export function storeHasForgetArtifact(
  store: Store,
  chatId: string,
  memberId: string | null,
): boolean {
  if (memberId !== null) {
    const profile = getMemberProfile(store, memberId)?.body ?? "";
    if (looksLikeForgetArtifact(profile)) return true;
  }
  for (const day of listRecentDiaryDays(store, chatId, FORGET_MAX_DAYS)) {
    for (const note of day.notes) {
      if (looksLikeForgetArtifact(note.body)) return true;
    }
  }
  return false;
}

/** Re-export note type for tests that inspect Diary after forget. */
export type { DiaryNote };
