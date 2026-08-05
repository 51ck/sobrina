/**
 * Capped Diary recall (T65). See
 * .scratch/memory/issues/08-capped-recall-tool.md, spec/memory.md
 * (Recall), ADR 0007.
 *
 * Matching is a **crude** normalized prefix in TypeScript — lowercase,
 * `ё`→`е`, strip punctuation, tokenize, bidirectional stem-prefix.
 * Documented as crude so Phase 3 can swap it (trigram FTS5 trigger in
 * `.scratch/memory/backlog.md`) without a spec fight. No embeddings.
 */
import { counter } from "./counter.ts";
import {
  RECALL_MAX_RESULTS,
  RECALL_RESULT_BUDGET_CHARS,
  RECALL_WINDOW_RADIUS_CHARS,
} from "./memorybudget.ts";
import { readDiaryRange, type DiaryNote } from "./memory.ts";
import type { Store } from "./store.ts";

export {
  RECALL_MAX_RESULTS,
  RECALL_RESULT_BUDGET_CHARS,
  RECALL_WINDOW_RADIUS_CHARS,
} from "./memorybudget.ts";

/** One capped recall hit — dated window around the match. */
export type RecallNote = {
  readonly dayKey: string;
  readonly excerpt: string;
  /** Distinct query tokens matched (ranking). */
  readonly score: number;
};

export type RecallDiaryResult = {
  readonly notes: readonly RecallNote[];
  /** True when nothing matched — agent must say so, not invent. */
  readonly empty: boolean;
};

export type RecallDiaryOptions = {
  readonly fromDayKey?: string;
  readonly toDayKey?: string;
};

/** Russian function words — never drive a match alone. */
const STOPWORDS = new Set([
  "на",
  "в",
  "во",
  "и",
  "а",
  "но",
  "про",
  "по",
  "с",
  "со",
  "к",
  "ко",
  "о",
  "об",
  "от",
  "до",
  "за",
  "из",
  "у",
  "не",
  "ни",
  "же",
  "ли",
  "бы",
  "то",
  "это",
  "как",
  "что",
  "я",
  "ты",
  "он",
  "она",
  "мы",
  "вы",
  "они",
  "мне",
  "тебе",
  "его",
  "её",
  "ее",
  "их",
]);

/** Stem prefix length for crude RU matching (T65.1). */
const STEM_LEN = 4;

/** Lowercase, ё→е, strip non-letters/digits. */
export function normalizeRecallText(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Query tokens after normalize + stopword drop (min length 3). */
export function tokenizeRecallQuery(query: string): string[] {
  const normalized = normalizeRecallText(query);
  if (!normalized) return [];
  return normalized
    .split(" ")
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function stemPrefix(token: string): string {
  return token.slice(0, Math.min(STEM_LEN, token.length));
}

/**
 * Bidirectional stem-prefix: «суде»↔«суд», «триггеры»↔«триггер».
 * Crude on purpose — see module doc.
 */
export function recallTokensMatch(queryToken: string, noteToken: string): boolean {
  const q = stemPrefix(queryToken);
  const n = stemPrefix(noteToken);
  if (!q || !n) return false;
  return noteToken.startsWith(q) || queryToken.startsWith(n);
}

function noteTokens(body: string): string[] {
  const normalized = normalizeRecallText(body);
  if (!normalized) return [];
  return normalized.split(" ").filter((t) => t.length >= 3);
}

function scoreNote(queryTokens: readonly string[], body: string): number {
  if (queryTokens.length === 0) return 0;
  const tokens = noteTokens(body);
  let score = 0;
  for (const q of queryTokens) {
    if (tokens.some((n) => recallTokensMatch(q, n))) {
      score += 1;
    }
  }
  return score;
}

/** T76 — whether a Diary/Profile prose chunk matches a forget/recall query. */
export function diaryBodyMatchesQuery(body: string, query: string): boolean {
  const queryTokens = tokenizeRecallQuery(query);
  return scoreNote(queryTokens, body) > 0;
}

/**
 * Window around the first matched token so the span stays visible.
 * Truncating from the head can drop the match (T65.2).
 */
export function windowAroundMatch(
  body: string,
  queryTokens: readonly string[],
  radiusChars: number = RECALL_WINDOW_RADIUS_CHARS,
): string {
  if (queryTokens.length === 0) {
    return body.slice(0, radiusChars * 2);
  }

  const normalizedBody = normalizeRecallText(body);
  // Find earliest match offset in the normalized string, then map back
  // approximately via the same normalize on a growing prefix of `body`.
  let bestStart = 0;
  let found = false;

  for (const q of queryTokens) {
    const prefix = stemPrefix(q);
    // Scan original body token-wise with character offsets.
    const re = /[\p{L}\p{N}]+/gu;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const raw = m[0]!;
      const norm = normalizeRecallText(raw);
      if (!norm) continue;
      if (recallTokensMatch(q, norm) || norm.startsWith(prefix)) {
        if (!found || m.index < bestStart) {
          bestStart = m.index;
          found = true;
        }
        break;
      }
    }
  }

  if (!found) {
    // Fallback: search normalized body for any stem prefix.
    for (const q of queryTokens) {
      const idx = normalizedBody.indexOf(stemPrefix(q));
      if (idx >= 0) {
        bestStart = Math.min(idx, Math.max(0, body.length - 1));
        found = true;
        break;
      }
    }
  }

  if (!found) {
    return body.slice(0, Math.min(body.length, radiusChars * 2));
  }

  const start = Math.max(0, bestStart - radiusChars);
  const end = Math.min(body.length, bestStart + radiusChars);
  let excerpt = body.slice(start, end).trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < body.length) excerpt = `${excerpt}…`;
  return excerpt;
}

type Ranked = {
  readonly note: DiaryNote;
  readonly score: number;
};

function rankNotes(
  notes: readonly DiaryNote[],
  queryTokens: readonly string[],
): Ranked[] {
  const ranked: Ranked[] = [];
  for (const note of notes) {
    const score = scoreNote(queryTokens, note.body);
    if (score > 0) {
      ranked.push({ note, score });
    }
  }
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.note.dayKey !== b.note.dayKey) {
      return a.note.dayKey < b.note.dayKey ? 1 : -1;
    }
    return b.note.seq - a.note.seq;
  });
  return ranked;
}

function applyCaps(
  ranked: readonly Ranked[],
  queryTokens: readonly string[],
): RecallNote[] {
  const out: RecallNote[] = [];
  let totalChars = 0;

  for (const { note, score } of ranked) {
    if (out.length >= RECALL_MAX_RESULTS) break;

    const remaining = RECALL_RESULT_BUDGET_CHARS - totalChars;
    if (remaining <= 0) break;

    // Never head-truncate a window — that can drop the matched span
    // (T65.2). Shrink the radius to fit, or skip the note.
    let excerpt = windowAroundMatch(note.body, queryTokens);
    if (excerpt.length > remaining) {
      const radius = Math.max(8, Math.floor((remaining - 2) / 2));
      excerpt = windowAroundMatch(note.body, queryTokens, radius);
      if (excerpt.length > remaining) {
        continue;
      }
    }
    if (excerpt.length === 0) continue;

    out.push({ dayKey: note.dayKey, excerpt, score });
    totalChars += excerpt.length;
  }

  return out;
}

/**
 * T65 — recall this chat's Diary. Chat scope is the verb argument: a
 * caller cannot point the search at another chat without passing that
 * chat's id (tool closes over the turn's chatId — T65.6).
 */
export function recallDiary(
  store: Store,
  chatId: string,
  query: string,
  options: RecallDiaryOptions = {},
): RecallDiaryResult {
  const trimmed = chatId.trim();
  if (!trimmed) {
    throw new Error("chatId must be non-empty");
  }

  const started = Date.now();
  const queryTokens = tokenizeRecallQuery(query);
  if (queryTokens.length === 0) {
    // T77.5 — empty rate includes stopword-only / blank queries.
    counter("memory.recall", {
      chatId: trimmed,
      empty: 1,
      result_count: 0,
      latency_ms: Date.now() - started,
      query_token_count: 0,
    });
    return { notes: [], empty: true };
  }

  const from = options.fromDayKey?.trim() || "0001-01-01";
  const to = options.toDayKey?.trim() || "9999-12-31";
  const days = readDiaryRange(store, trimmed, from, to);
  const notes = days.flatMap((d) => d.notes);

  const ranked = rankNotes(notes, queryTokens);
  const capped = applyCaps(ranked, queryTokens);
  const empty = capped.length === 0;
  counter("memory.recall", {
    chatId: trimmed,
    empty: empty ? 1 : 0,
    result_count: capped.length,
    latency_ms: Date.now() - started,
    query_token_count: queryTokens.length,
    scanned_notes: notes.length,
  });
  return { notes: capped, empty };
}
