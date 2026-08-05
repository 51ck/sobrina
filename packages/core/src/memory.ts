/**
 * Memory store verbs (T63). See
 * .scratch/memory/issues/01-memory-schema-store-verbs.md,
 * spec/memory.md, ADR 0008, ADR 0009.
 *
 * Three durable stores: Member Profile (member-keyed, crosses chats),
 * Chat Profile (chat-scoped), Diary notes (chat + Day key + seq). Cap
 * enforcement, injection, writer prompt, and agent tools are later
 * tickets (T64–T69) — this module is schema + verbs + the per-chat
 * memory write lock only.
 */
import { getOrCreateChat } from "./settings.ts";
import type { Store } from "./store.ts";

/** Free-form memory document (Member Profile or Chat Profile). */
export type MemoryProfile = {
  readonly body: string;
  readonly bodyChars: number;
  readonly revision: number;
  readonly source: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** One appended Diary note inside a Day. */
export type DiaryNote = {
  readonly chatId: string;
  readonly dayKey: string;
  readonly seq: number;
  readonly body: string;
  readonly bodyChars: number;
  readonly revision: number;
  readonly source: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** One Day's notes, as returned by last-N / range reads. */
export type DiaryDay = {
  readonly dayKey: string;
  readonly notes: readonly DiaryNote[];
};

export type MemoryWriteOptions = {
  /** Closing Session id — writer's idempotency key (ADR 0008). */
  readonly source?: string;
  /** When set, write fails if the stored revision differs. */
  readonly expectedRevision?: number;
};

/** Thrown when `expectedRevision` does not match the row on disk. */
export class MemoryRevisionConflictError extends Error {
  override readonly name = "MemoryRevisionConflictError";

  constructor(
    readonly kind: "member_profile" | "chat_profile" | "diary_note",
    readonly expected: number,
    readonly actual: number,
  ) {
    super(
      `Memory revision conflict (${kind}): expected ${String(expected)}, actual ${String(actual)}`,
    );
  }
}

function requireId(label: string, value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} must be non-empty`);
  }
  return trimmed;
}

function measureBody(body: string): number {
  // Character budget unit (T63.2 / memory board) — same estimator Session
  // transcript uses (`text.length`), so T64/T68 can assert against one
  // shared number without a tokenizer.
  return body.length;
}

function profileFromRow(row: {
  body: string;
  body_chars: number;
  revision: number;
  source: string | null;
  created_at: string;
  updated_at: string;
}): MemoryProfile {
  return {
    body: row.body,
    bodyChars: row.body_chars,
    revision: row.revision,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function noteFromRow(row: {
  chat_id: string;
  day_key: string;
  seq: number;
  body: string;
  body_chars: number;
  revision: number;
  source: string | null;
  created_at: string;
  updated_at: string;
}): DiaryNote {
  return {
    chatId: row.chat_id,
    dayKey: row.day_key,
    seq: row.seq,
    body: row.body,
    bodyChars: row.body_chars,
    revision: row.revision,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// T63.6 — per-chat memory write lock
// ---------------------------------------------------------------------------

/**
 * Tail of the per-chat memory-write chain. Lives outside SessionHub on
 * purpose: `closeIdle` deletes the Session entry *before* awaiting the
 * close hook, so T66's writer cannot reuse the Session mutex.
 */
const memoryQueues = new Map<string, Promise<void>>();

/**
 * T63.6 — serialise every memory write for `chatId`, chained the same
 * way {@link import("./session.ts").SessionHub.runTurn} chains turns.
 * A prior write's rejection never blocks the next.
 */
export async function withChatMemoryLock<T>(
  chatId: string,
  fn: () => T | Promise<T>,
): Promise<T> {
  const id = requireId("chatId", chatId);
  const priorSettled = memoryQueues.get(id) ?? Promise.resolve();
  const result = priorSettled.then(fn);
  memoryQueues.set(
    id,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

/** Test-only — drop lock state between cases. */
export function resetChatMemoryLocksForTests(): void {
  memoryQueues.clear();
}

// ---------------------------------------------------------------------------
// T63.4 — Profile read/write
// ---------------------------------------------------------------------------

/** Read the Member Profile; `null` when none has been written yet. */
export function getMemberProfile(
  store: Store,
  memberId: string,
): MemoryProfile | null {
  const id = requireId("memberId", memberId);
  const row = store.db
    .query(
      `SELECT body, body_chars, revision, source, created_at, updated_at
       FROM member_profiles WHERE member_id = ?`,
    )
    .get(id) as
    | {
        body: string;
        body_chars: number;
        revision: number;
        source: string | null;
        created_at: string;
        updated_at: string;
      }
    | null;
  return row === null ? null : profileFromRow(row);
}

/**
 * Write the Member Profile. `chatId` is the Session chat whose memory
 * lock serialises the write (Member Profile data itself is member-keyed
 * and crosses chats — ADR 0009).
 */
export async function writeMemberProfile(
  store: Store,
  chatId: string,
  memberId: string,
  body: string,
  options: MemoryWriteOptions = {},
): Promise<MemoryProfile> {
  const mid = requireId("memberId", memberId);
  return withChatMemoryLock(chatId, () => {
    const bodyChars = measureBody(body);
    const existing = getMemberProfile(store, mid);
    if (
      options.expectedRevision !== undefined &&
      (existing?.revision ?? 0) !== options.expectedRevision
    ) {
      throw new MemoryRevisionConflictError(
        "member_profile",
        options.expectedRevision,
        existing?.revision ?? 0,
      );
    }
    const source = options.source ?? null;
    if (existing === null) {
      store.db
        .query(
          `INSERT INTO member_profiles
             (member_id, body, body_chars, revision, source)
           VALUES (?, ?, ?, 1, ?)`,
        )
        .run(mid, body, bodyChars, source);
    } else {
      store.db
        .query(
          `UPDATE member_profiles
           SET body = ?, body_chars = ?, revision = revision + 1,
               source = ?, updated_at = datetime('now')
           WHERE member_id = ?`,
        )
        .run(body, bodyChars, source, mid);
    }
    const written = getMemberProfile(store, mid);
    if (written === null) {
      throw new Error("writeMemberProfile: row missing after write");
    }
    return written;
  });
}

/** Read the Chat Profile; `null` when none has been written yet. */
export function getChatProfile(
  store: Store,
  chatId: string,
): MemoryProfile | null {
  const id = requireId("chatId", chatId);
  const row = store.db
    .query(
      `SELECT body, body_chars, revision, source, created_at, updated_at
       FROM chat_profiles WHERE chat_id = ?`,
    )
    .get(id) as
    | {
        body: string;
        body_chars: number;
        revision: number;
        source: string | null;
        created_at: string;
        updated_at: string;
      }
    | null;
  return row === null ? null : profileFromRow(row);
}

/** Write the Chat Profile (chat-scoped). Ensures the chat row exists. */
export async function writeChatProfile(
  store: Store,
  chatId: string,
  body: string,
  options: MemoryWriteOptions = {},
): Promise<MemoryProfile> {
  const id = requireId("chatId", chatId);
  return withChatMemoryLock(id, () => {
    getOrCreateChat(store, id);
    const bodyChars = measureBody(body);
    const existing = getChatProfile(store, id);
    if (
      options.expectedRevision !== undefined &&
      (existing?.revision ?? 0) !== options.expectedRevision
    ) {
      throw new MemoryRevisionConflictError(
        "chat_profile",
        options.expectedRevision,
        existing?.revision ?? 0,
      );
    }
    const source = options.source ?? null;
    if (existing === null) {
      store.db
        .query(
          `INSERT INTO chat_profiles
             (chat_id, body, body_chars, revision, source)
           VALUES (?, ?, ?, 1, ?)`,
        )
        .run(id, body, bodyChars, source);
    } else {
      store.db
        .query(
          `UPDATE chat_profiles
           SET body = ?, body_chars = ?, revision = revision + 1,
               source = ?, updated_at = datetime('now')
           WHERE chat_id = ?`,
        )
        .run(body, bodyChars, source, id);
    }
    const written = getChatProfile(store, id);
    if (written === null) {
      throw new Error("writeChatProfile: row missing after write");
    }
    return written;
  });
}

// ---------------------------------------------------------------------------
// T63.5 — Diary verbs
// ---------------------------------------------------------------------------

const NOTE_SELECT = `chat_id, day_key, seq, body, body_chars, revision, source, created_at, updated_at`;

/** Read one Day's notes in `seq` order. Empty array if none — never throws. */
export function readDiaryDay(
  store: Store,
  chatId: string,
  dayKey: string,
): DiaryNote[] {
  const cid = requireId("chatId", chatId);
  const key = requireId("dayKey", dayKey);
  const rows = store.db
    .query(
      `SELECT ${NOTE_SELECT}
       FROM diary_notes
       WHERE chat_id = ? AND day_key = ?
       ORDER BY seq ASC`,
    )
    .all(cid, key) as Array<{
    chat_id: string;
    day_key: string;
    seq: number;
    body: string;
    body_chars: number;
    revision: number;
    source: string | null;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map(noteFromRow);
}

/**
 * Append one note to a Day (or replace the writer's own note when
 * `source` matches — ADR 0008 idempotency). Does **not** require a
 * `days` ledger row.
 */
export async function appendDiaryNote(
  store: Store,
  chatId: string,
  dayKey: string,
  body: string,
  options: MemoryWriteOptions = {},
): Promise<DiaryNote> {
  const cid = requireId("chatId", chatId);
  const key = requireId("dayKey", dayKey);
  return withChatMemoryLock(cid, () => {
    getOrCreateChat(store, cid);
    const bodyChars = measureBody(body);
    const source = options.source ?? null;

    if (source !== null) {
      const existing = store.db
        .query(
          `SELECT ${NOTE_SELECT}
           FROM diary_notes
           WHERE chat_id = ? AND day_key = ? AND source = ?`,
        )
        .get(cid, key, source) as
        | {
            chat_id: string;
            day_key: string;
            seq: number;
            body: string;
            body_chars: number;
            revision: number;
            source: string | null;
            created_at: string;
            updated_at: string;
          }
        | null;
      if (existing !== null) {
        if (
          options.expectedRevision !== undefined &&
          existing.revision !== options.expectedRevision
        ) {
          throw new MemoryRevisionConflictError(
            "diary_note",
            options.expectedRevision,
            existing.revision,
          );
        }
        store.db
          .query(
            `UPDATE diary_notes
             SET body = ?, body_chars = ?, revision = revision + 1,
                 updated_at = datetime('now')
             WHERE chat_id = ? AND day_key = ? AND seq = ?`,
          )
          .run(body, bodyChars, cid, key, existing.seq);
        const updated = store.db
          .query(
            `SELECT ${NOTE_SELECT}
             FROM diary_notes
             WHERE chat_id = ? AND day_key = ? AND seq = ?`,
          )
          .get(cid, key, existing.seq) as {
          chat_id: string;
          day_key: string;
          seq: number;
          body: string;
          body_chars: number;
          revision: number;
          source: string | null;
          created_at: string;
          updated_at: string;
        };
        return noteFromRow(updated);
      }
    }

    const maxRow = store.db
      .query(
        `SELECT COALESCE(MAX(seq), 0) AS max_seq
         FROM diary_notes WHERE chat_id = ? AND day_key = ?`,
      )
      .get(cid, key) as { max_seq: number };
    const seq = maxRow.max_seq + 1;
    store.db
      .query(
        `INSERT INTO diary_notes
           (chat_id, day_key, seq, body, body_chars, revision, source)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(cid, key, seq, body, bodyChars, source);
    const inserted = store.db
      .query(
        `SELECT ${NOTE_SELECT}
         FROM diary_notes
         WHERE chat_id = ? AND day_key = ? AND seq = ?`,
      )
      .get(cid, key, seq) as {
      chat_id: string;
      day_key: string;
      seq: number;
      body: string;
      body_chars: number;
      revision: number;
      source: string | null;
      created_at: string;
      updated_at: string;
    };
    return noteFromRow(inserted);
  });
}

/**
 * Compaction only — replace every note for one Day with `notes`, in
 * order. Other Days are untouched. Empty `notes` clears the Day.
 */
export async function replaceDiaryDay(
  store: Store,
  chatId: string,
  dayKey: string,
  notes: readonly { readonly body: string; readonly source?: string }[],
): Promise<DiaryNote[]> {
  const cid = requireId("chatId", chatId);
  const key = requireId("dayKey", dayKey);
  return withChatMemoryLock(cid, () => {
    getOrCreateChat(store, cid);
    const run = store.db.transaction(() => {
      store.db
        .query("DELETE FROM diary_notes WHERE chat_id = ? AND day_key = ?")
        .run(cid, key);
      let seq = 0;
      for (const note of notes) {
        seq += 1;
        store.db
          .query(
            `INSERT INTO diary_notes
               (chat_id, day_key, seq, body, body_chars, revision, source)
             VALUES (?, ?, ?, ?, ?, 1, ?)`,
          )
          .run(
            cid,
            key,
            seq,
            note.body,
            measureBody(note.body),
            note.source ?? null,
          );
      }
    });
    run();
    return readDiaryDay(store, cid, key);
  });
}

/**
 * Last N distinct Days that have notes, newest Day key first. Each
 * Day's notes stay oldest-first (`seq` ascending).
 */
export function listRecentDiaryDays(
  store: Store,
  chatId: string,
  n: number,
): DiaryDay[] {
  const cid = requireId("chatId", chatId);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error("n must be a non-negative integer");
  }
  if (n === 0) return [];
  const dayKeys = store.db
    .query(
      `SELECT day_key FROM diary_notes
       WHERE chat_id = ?
       GROUP BY day_key
       ORDER BY day_key DESC
       LIMIT ?`,
    )
    .all(cid, n) as Array<{ day_key: string }>;
  return dayKeys.map((row) => ({
    dayKey: row.day_key,
    notes: readDiaryDay(store, cid, row.day_key),
  }));
}

/**
 * Notes for Days whose key is in `[fromDayKey, toDayKey]` inclusive,
 * Days newest-first, notes within a Day oldest-first.
 */
export function readDiaryRange(
  store: Store,
  chatId: string,
  fromDayKey: string,
  toDayKey: string,
): DiaryDay[] {
  const cid = requireId("chatId", chatId);
  const from = requireId("fromDayKey", fromDayKey);
  const to = requireId("toDayKey", toDayKey);
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  const dayKeys = store.db
    .query(
      `SELECT day_key FROM diary_notes
       WHERE chat_id = ? AND day_key >= ? AND day_key <= ?
       GROUP BY day_key
       ORDER BY day_key DESC`,
    )
    .all(cid, lo, hi) as Array<{ day_key: string }>;
  return dayKeys.map((row) => ({
    dayKey: row.day_key,
    notes: readDiaryDay(store, cid, row.day_key),
  }));
}
