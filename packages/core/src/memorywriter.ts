/**
 * Memory writer pass (T66) + save-policy gate (T67) + caps (T68) +
 * forget path (T76). See
 * .scratch/memory/issues/04-memory-writer-pass.md,
 * .scratch/memory/issues/05-save-policy.md,
 * .scratch/memory/issues/07-caps-enforcement.md,
 * .scratch/memory/issues/09-forget-path.md, ADR 0007, ADR 0008,
 * spec/memory.md (Memory writer / Forgetting).
 *
 * Sole automatic write path: Session `onIdleClose`. Uses
 * {@link withChatMemoryLock}, not the Session mutex — `closeIdle`
 * deletes the Session entry before awaiting the hook.
 *
 * Cap enforcement (T68): Profile compress-to-fit and per-Day Diary
 * compaction run inside the same write lock. Shares T64 budgets +
 * {@link import("./memorybudget.ts").estimateTokens}.
 * Forget (T76): `forgetQueries` strip matching Profile/Diary prose via
 * the T65 matcher — no tombstone of the request is stored.
 */
import { z } from "zod";
import type { MastraModelConfig } from "@mastra/core/llm";
import { createSobriAgent } from "./agent.ts";
import { counter } from "./counter.ts";
import { computeDayKey } from "./day.ts";
import {
  CHAT_PROFILE_BUDGET_CHARS,
  DIARY_DAY_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
} from "./memorybudget.ts";
import {
  enforceDiaryDayCap,
  enforceProfileCap,
} from "./memorycaps.ts";
import {
  getChatProfile,
  getMemberProfile,
  readDiaryDay,
  withChatMemoryLock,
} from "./memory.ts";
import {
  applyForgetQueriesUnlocked,
  looksLikeForgetArtifact,
} from "./memoryforget.ts";
import {
  writerPayloadHasFirstPersonSobri,
  writerPayloadViolatesPolicy,
} from "./memorypolicy.ts";
import { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";
import { listChatRoster } from "./memberidentity.ts";
import type { MemberGender } from "./memberidentity.ts";
import type { TranscriptEntry } from "./session.ts";
import { getOrCreateChat } from "./settings.ts";
import type { Store } from "./store.ts";

/** Pathological-chat guard — well above a busy group's ~10–20 closes/Day. */
export const MEMORY_WRITER_MAX_PASSES_PER_DAY = 40;

/** Exactly one schema-repair retry (T66.8), then give up and log. */
export const MEMORY_WRITER_SCHEMA_REPAIR_ATTEMPTS = 1;

/** Low temperature — archivist, not persona. */
export const MEMORY_WRITER_TEMPERATURE = 0.2;

const memberEditSchema = z.object({
  memberId: z.string().min(1),
  body: z.string().optional(),
  addressForm: z.string().optional(),
  gender: z.enum(["male", "female", "unknown"]).optional(),
});

/**
 * T66.2 — structured edit schema. `.strict()` so `{ nope: true }` cannot
 * silently become empty-edits via unknown-key strip + defaults.
 */
export const memoryWriterEditsSchema = z
  .object({
    /** T76 — topic queries for targeted removal (T65 matcher). */
    forgetQueries: z.array(z.string().min(1)).max(8).default([]),
    memberEdits: z.array(memberEditSchema).default([]),
    chatProfileBody: z.string().nullable().optional(),
    diaryNote: z.string().nullable().optional(),
  })
  .strict();

export type MemoryWriterEdits = z.infer<typeof memoryWriterEditsSchema>;

export type MemoryWriterCloseContext = {
  readonly chatId: string;
  readonly source: string;
  readonly dayKey: string;
  readonly transcript: readonly TranscriptEntry[];
};

export type MemoryWriterInput = {
  readonly chatId: string;
  readonly dayKey: string;
  readonly source: string;
  readonly transcript: readonly TranscriptEntry[];
  readonly speakerMemberId: string | null;
  readonly memberProfileBody: string;
  readonly chatProfileBody: string;
  readonly todayNotes: readonly string[];
};

/** Injectable writer seam — mirrors {@link import("./sessionturn.ts").SessionTurnAgent}. */
export type MemoryWriter = {
  extract(
    input: MemoryWriterInput,
    repairError?: string,
  ): Promise<unknown>;
};

export type CreateMemoryWriter = (
  ctx: MemoryWriterCloseContext,
) => MemoryWriter;

export type MemoryWriterPassDeps = {
  readonly store: Store;
  readonly createWriter: CreateMemoryWriter;
  /** Injectable clock for Day key + rate-cap window. */
  readonly now?: () => Date;
  readonly log?: (line: Record<string, unknown>) => void;
};

/** Pass timestamps per chat — rolling 24h window (T66.7). */
const passTimes = new Map<string, number[]>();

const ROLLING_DAY_MS = 24 * 60 * 60 * 1000;

/** In-flight writer promises — SIGTERM drains these (T66.9). */
const pendingWriters = new Set<Promise<void>>();

/** Test-only. */
export function resetMemoryWriterStateForTests(): void {
  passTimes.clear();
  pendingWriters.clear();
}

export function pendingMemoryWriterCount(): number {
  return pendingWriters.size;
}

/**
 * Await in-flight writers under `timeoutMs`. Returns whether every
 * pending writer settled before the deadline (T66.9).
 * T77.2 — on timeout emit `memory.writer.dropped_on_exit`.
 */
export async function awaitPendingMemoryWriters(
  timeoutMs: number,
): Promise<boolean> {
  if (pendingWriters.size === 0) return true;
  const atStart = pendingWriters.size;
  const all = Promise.allSettled(pendingWriters).then(() => true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const drained = await Promise.race([
      all,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    if (!drained) {
      counter("memory.writer.dropped_on_exit", {
        pending_at_start: atStart,
        pending_at_exit: pendingWriters.size,
        timeout_ms: timeoutMs,
      });
    }
    return drained;
  } finally {
    clearTimeout(timer);
  }
}

export function transcriptHasMemberSpeech(
  transcript: readonly TranscriptEntry[],
): boolean {
  return transcript.some(
    (entry) => entry.role === "member" && entry.text.trim() !== "",
  );
}

/** Primary speaker = last member line with a memberId, else first, else null. */
export function pickSpeakerMemberId(
  transcript: readonly TranscriptEntry[],
): string | null {
  let first: string | null = null;
  let last: string | null = null;
  for (const entry of transcript) {
    if (entry.role !== "member" || !entry.memberId) continue;
    if (first === null) first = entry.memberId;
    last = entry.memberId;
  }
  return last ?? first;
}

export function collectWriterPayloadTexts(edits: MemoryWriterEdits): string[] {
  const texts: string[] = [];
  for (const edit of edits.memberEdits) {
    if (edit.body !== undefined) texts.push(edit.body);
    if (edit.addressForm !== undefined) texts.push(edit.addressForm);
  }
  if (edits.chatProfileBody) texts.push(edits.chatProfileBody);
  if (edits.diaryNote) texts.push(edits.diaryNote);
  return texts;
}

export function parseMemoryWriterEdits(
  raw: unknown,
):
  | { ok: true; edits: MemoryWriterEdits }
  | { ok: false; error: string } {
  const parsed = memoryWriterEditsSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message };
  }
  return { ok: true, edits: parsed.data };
}

/**
 * Schema-valid edits that still violate policy / first-person rules —
 * rejected as a unit (T66.2 / T67.5).
 */
export function rejectWriterEditsIfUnsafe(
  edits: MemoryWriterEdits,
): string | null {
  const texts = collectWriterPayloadTexts(edits);
  if (writerPayloadViolatesPolicy(texts)) {
    return "policy_violation";
  }
  if (writerPayloadHasFirstPersonSobri(texts)) {
    return "first_person_sobri";
  }
  // T76.5 — refuse payloads that try to persist a tombstone of the request.
  for (const text of texts) {
    if (looksLikeForgetArtifact(text)) {
      return "forget_artifact";
    }
  }
  return null;
}

export function isEmptyWriterEdits(edits: MemoryWriterEdits): boolean {
  const noMembers = edits.memberEdits.every(
    (e) =>
      e.body === undefined &&
      e.addressForm === undefined &&
      e.gender === undefined,
  );
  const noForget = (edits.forgetQueries?.length ?? 0) === 0;
  return (
    noForget &&
    noMembers &&
    (edits.chatProfileBody === null || edits.chatProfileBody === undefined) &&
    (edits.diaryNote === null || edits.diaryNote === undefined)
  );
}

function defaultLog(line: Record<string, unknown>): void {
  console.log(JSON.stringify(line));
}

function underRateCap(chatId: string, nowMs: number): boolean {
  const cutoff = nowMs - ROLLING_DAY_MS;
  const kept = (passTimes.get(chatId) ?? []).filter((t) => t > cutoff);
  passTimes.set(chatId, kept);
  return kept.length < MEMORY_WRITER_MAX_PASSES_PER_DAY;
}

function bumpRateCap(chatId: string, nowMs: number): void {
  const cutoff = nowMs - ROLLING_DAY_MS;
  const kept = (passTimes.get(chatId) ?? []).filter((t) => t > cutoff);
  kept.push(nowMs);
  passTimes.set(chatId, kept);
}

export function buildWriterUserPrompt(input: MemoryWriterInput): string {
  const lines = input.transcript.map((e) => {
    const who =
      e.role === "sobri"
        ? "sobri"
        : (e.memberId ?? "member");
    return `[${who}] ${e.text}`;
  });
  return [
    `chatId=${input.chatId}`,
    `dayKey=${input.dayKey}`,
    `source=${input.source}`,
    `speakerMemberId=${input.speakerMemberId ?? ""}`,
    "",
    "## Member Profile (speaker)",
    input.memberProfileBody || "(пусто)",
    "",
    "## Chat Profile",
    input.chatProfileBody || "(пусто)",
    "",
    "## Today's Diary notes",
    input.todayNotes.length === 0
      ? "(пусто)"
      : input.todayNotes.map((n, i) => `${i + 1}. ${n}`).join("\n"),
    "",
    "## Recent exchange",
    lines.join("\n") || "(пусто)",
  ].join("\n");
}

/**
 * Build the bounded input window (T66.5) — recent exchange + speaker
 * Profile + Chat Profile + today's notes only.
 */
export function buildMemoryWriterInput(
  store: Store,
  ctx: MemoryWriterCloseContext,
): MemoryWriterInput {
  const speakerMemberId = pickSpeakerMemberId(ctx.transcript);
  const memberProfile =
    speakerMemberId === null
      ? null
      : getMemberProfile(store, speakerMemberId);
  const chatProfile = getChatProfile(store, ctx.chatId);
  const todayNotes = readDiaryDay(store, ctx.chatId, ctx.dayKey).map(
    (n) => n.body,
  );
  return {
    chatId: ctx.chatId,
    dayKey: ctx.dayKey,
    source: ctx.source,
    transcript: ctx.transcript,
    speakerMemberId,
    memberProfileBody: memberProfile?.body ?? "",
    chatProfileBody: chatProfile?.body ?? "",
    todayNotes,
  };
}

/**
 * Apply schema-valid, policy-clean edits in one memory lock + one SQLite
 * transaction (T66.2). Identity columns go through the T74 setters'
 * SQL shape inside the same lock to avoid nested-lock deadlock.
 * T68 compresses Profiles and compacts the Day after append.
 */
export async function applyMemoryWriterEdits(
  store: Store,
  chatId: string,
  dayKey: string,
  source: string,
  edits: MemoryWriterEdits,
  log: (line: Record<string, unknown>) => void = defaultLog,
  /** Speaker whose Member Profile a forget pass should strip (T76.2). */
  speakerMemberId: string | null = null,
): Promise<void> {
  if (isEmptyWriterEdits(edits)) return;

  await withChatMemoryLock(chatId, () => {
    const checklistLabels = listChatRoster(store, chatId).flatMap((entry) => {
      const labels: string[] = [];
      if (entry.name) labels.push(entry.name);
      if (entry.addressForm) labels.push(entry.addressForm);
      return labels;
    });

    const run = store.db.transaction(() => {
      // T76.2/T76.3 — strip matching material before ordinary edits land.
      const forgetQueries = edits.forgetQueries ?? [];
      if (forgetQueries.length > 0) {
        const forgetMemberId =
          speakerMemberId ??
          edits.memberEdits.find((e) => e.memberId)?.memberId ??
          null;
        const forgetResult = applyForgetQueriesUnlocked(
          store,
          chatId,
          forgetMemberId,
          forgetQueries,
          writeMemberProfileUnlocked,
          replaceDiaryDayUnlocked,
          source,
        );
        log({
          event: "memory.forget.applied",
          chatId,
          ...forgetResult,
          queries: forgetQueries.length,
        });
      }

      for (const edit of edits.memberEdits) {
        if (edit.body !== undefined) {
          const previous = getMemberProfile(store, edit.memberId)?.body ?? null;
          const capped = enforceProfileCap(
            edit.body,
            previous,
            MEMBER_PROFILE_BUDGET_CHARS,
          );
          logProfileCap(log, chatId, "member_profile", edit.memberId, capped);
          writeMemberProfileUnlocked(
            store,
            edit.memberId,
            capped.body,
            source,
          );
        }
        if (edit.addressForm !== undefined) {
          setAddressFormUnlocked(store, edit.memberId, edit.addressForm);
        }
        if (edit.gender !== undefined) {
          setGenderUnlocked(store, edit.memberId, edit.gender);
        }
      }
      if (
        edits.chatProfileBody !== null &&
        edits.chatProfileBody !== undefined
      ) {
        const previous = getChatProfile(store, chatId)?.body ?? null;
        const capped = enforceProfileCap(
          edits.chatProfileBody,
          previous,
          CHAT_PROFILE_BUDGET_CHARS,
          { checklistLabels },
        );
        logProfileCap(log, chatId, "chat_profile", chatId, capped);
        writeChatProfileUnlocked(store, chatId, capped.body, source);
      }
      // T76.1 — on a forget pass the prompt forbids diaryNote; still skip
      // appending when forgetQueries are present so a model slip cannot
      // re-record the request as today's note.
      if (
        forgetQueries.length === 0 &&
        edits.diaryNote !== null &&
        edits.diaryNote !== undefined
      ) {
        appendDiaryNoteUnlocked(
          store,
          chatId,
          dayKey,
          edits.diaryNote,
          source,
        );
      }

      // T68.2 — newest note already durable; compact older notes if needed.
      const dayNotes = readDiaryDay(store, chatId, dayKey);
      const diaryCap = enforceDiaryDayCap(dayNotes, DIARY_DAY_BUDGET_CHARS);
      const diaryChars = diaryCap.notes.reduce((s, n) => s + n.body.length, 0);
      // T77.3 — per-Day size / notes / compaction / over-cap sample.
      counter("memory.cap", {
        kind: "diary_day",
        chatId,
        chars: diaryChars,
        budget: DIARY_DAY_BUDGET_CHARS,
        notes: diaryCap.notes.length,
        over_cap: diaryCap.overCapPersisted ? 1 : 0,
        compacted: diaryCap.compacted ? 1 : 0,
        preservation_failed: diaryCap.preservationFailed ? 1 : 0,
      });
      if (diaryCap.preservationFailed) {
        log({
          event: "memory.diary.compaction_preservation_failed",
          chatId,
          dayKey,
        });
      } else if (diaryCap.compacted) {
        replaceDiaryDayUnlocked(store, chatId, dayKey, diaryCap.notes);
        log({
          event: "memory.diary.compacted",
          chatId,
          dayKey,
          notes: diaryCap.notes.length,
        });
      }
      if (diaryCap.overCapPersisted) {
        log({
          event: "memory.diary.over_cap_persisted",
          chatId,
          dayKey,
          chars: diaryChars,
          budget: DIARY_DAY_BUDGET_CHARS,
        });
      }
    });
    run();
  });
}

function logProfileCap(
  log: (line: Record<string, unknown>) => void,
  chatId: string,
  kind: "member_profile" | "chat_profile",
  id: string,
  capped: ReturnType<typeof enforceProfileCap>,
): void {
  const budget =
    kind === "member_profile"
      ? MEMBER_PROFILE_BUDGET_CHARS
      : CHAT_PROFILE_BUDGET_CHARS;
  // T77.3 — size sample every write (distribution), plus over-cap flag.
  counter("memory.cap", {
    kind,
    chatId,
    chars: capped.body.length,
    budget,
    over_cap: capped.overCapPersisted ? 1 : 0,
    anti_amnesia_rejected: capped.antiAmnesiaRejected ? 1 : 0,
  });
  if (capped.antiAmnesiaRejected) {
    log({
      event: "memory.profile.anti_amnesia_rejected",
      chatId,
      kind,
      id,
    });
  }
  if (capped.overCapPersisted) {
    log({
      event: "memory.profile.over_cap_persisted",
      chatId,
      kind,
      id,
      chars: capped.body.length,
      budget,
    });
  }
}

// --- unlocked helpers (caller holds withChatMemoryLock) -----------------

function writeMemberProfileUnlocked(
  store: Store,
  memberId: string,
  body: string,
  source: string,
): void {
  const bodyChars = body.length;
  const existing = getMemberProfile(store, memberId);
  if (existing === null) {
    store.db
      .query(
        `INSERT INTO member_profiles
           (member_id, body, body_chars, revision, source)
         VALUES (?, ?, ?, 1, ?)`,
      )
      .run(memberId, body, bodyChars, source);
  } else {
    store.db
      .query(
        `UPDATE member_profiles
         SET body = ?, body_chars = ?, revision = revision + 1,
             source = ?, updated_at = datetime('now')
         WHERE member_id = ?`,
      )
      .run(body, bodyChars, source, memberId);
  }
}

function writeChatProfileUnlocked(
  store: Store,
  chatId: string,
  body: string,
  source: string,
): void {
  getOrCreateChat(store, chatId);
  const bodyChars = body.length;
  const existing = getChatProfile(store, chatId);
  if (existing === null) {
    store.db
      .query(
        `INSERT INTO chat_profiles
           (chat_id, body, body_chars, revision, source)
         VALUES (?, ?, ?, 1, ?)`,
      )
      .run(chatId, body, bodyChars, source);
  } else {
    store.db
      .query(
        `UPDATE chat_profiles
         SET body = ?, body_chars = ?, revision = revision + 1,
             source = ?, updated_at = datetime('now')
         WHERE chat_id = ?`,
      )
      .run(body, bodyChars, source, chatId);
  }
}

function appendDiaryNoteUnlocked(
  store: Store,
  chatId: string,
  dayKey: string,
  body: string,
  source: string,
): void {
  getOrCreateChat(store, chatId);
  const bodyChars = body.length;
  const existing = store.db
    .query(
      `SELECT seq FROM diary_notes
       WHERE chat_id = ? AND day_key = ? AND source = ?`,
    )
    .get(chatId, dayKey, source) as { seq: number } | null;
  if (existing !== null) {
    store.db
      .query(
        `UPDATE diary_notes
         SET body = ?, body_chars = ?, revision = revision + 1,
             updated_at = datetime('now')
         WHERE chat_id = ? AND day_key = ? AND seq = ?`,
      )
      .run(body, bodyChars, chatId, dayKey, existing.seq);
    return;
  }
  const maxRow = store.db
    .query(
      `SELECT COALESCE(MAX(seq), 0) AS max_seq
       FROM diary_notes WHERE chat_id = ? AND day_key = ?`,
    )
    .get(chatId, dayKey) as { max_seq: number };
  store.db
    .query(
      `INSERT INTO diary_notes
         (chat_id, day_key, seq, body, body_chars, revision, source)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(chatId, dayKey, maxRow.max_seq + 1, body, bodyChars, source);
}

/** Compaction only — caller holds {@link withChatMemoryLock}. */
function replaceDiaryDayUnlocked(
  store: Store,
  chatId: string,
  dayKey: string,
  notes: readonly { readonly body: string; readonly source: string }[],
): void {
  getOrCreateChat(store, chatId);
  store.db
    .query("DELETE FROM diary_notes WHERE chat_id = ? AND day_key = ?")
    .run(chatId, dayKey);
  let seq = 0;
  for (const note of notes) {
    seq += 1;
    store.db
      .query(
        `INSERT INTO diary_notes
           (chat_id, day_key, seq, body, body_chars, revision, source)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(chatId, dayKey, seq, note.body, note.body.length, note.source);
  }
}

function setAddressFormUnlocked(
  store: Store,
  memberId: string,
  addressForm: string,
): void {
  const existing = getMemberProfile(store, memberId);
  if (existing === null) {
    store.db
      .query(
        `INSERT INTO member_profiles
           (member_id, body, body_chars, revision, address_form, gender)
         VALUES (?, '', 0, 1, ?, 'unknown')`,
      )
      .run(memberId, addressForm);
  } else {
    store.db
      .query(
        `UPDATE member_profiles
         SET address_form = ?, updated_at = datetime('now')
         WHERE member_id = ?`,
      )
      .run(addressForm, memberId);
  }
}

function setGenderUnlocked(
  store: Store,
  memberId: string,
  gender: MemberGender,
): void {
  const existing = getMemberProfile(store, memberId);
  if (existing === null) {
    store.db
      .query(
        `INSERT INTO member_profiles
           (member_id, body, body_chars, revision, gender)
         VALUES (?, '', 0, 1, ?)`,
      )
      .run(memberId, gender);
  } else {
    store.db
      .query(
        `UPDATE member_profiles
         SET gender = ?, updated_at = datetime('now')
         WHERE member_id = ?`,
      )
      .run(gender, memberId);
  }
}

/** T77.2 — extract outcome for the writer counter (no prose). */
type WriterExtractOutcome =
  | { readonly kind: "ok"; readonly edits: MemoryWriterEdits; readonly retries: number }
  | { readonly kind: "provider_error"; readonly retries: number }
  | { readonly kind: "schema_invalid"; readonly retries: number }
  | {
      readonly kind: "policy_rejected";
      readonly retries: number;
      readonly reason: string;
    };

async function extractWithRepair(
  writer: MemoryWriter,
  input: MemoryWriterInput,
  log: (line: Record<string, unknown>) => void,
): Promise<WriterExtractOutcome> {
  let repairError: string | undefined;
  let retries = 0;
  for (
    let attempt = 0;
    attempt <= MEMORY_WRITER_SCHEMA_REPAIR_ATTEMPTS;
    attempt += 1
  ) {
    let raw: unknown;
    try {
      raw = await writer.extract(input, repairError);
    } catch (err) {
      log({
        event: "memory.writer.extract_failed",
        chatId: input.chatId,
        source: input.source,
        attempt,
        error: err instanceof Error ? err.message : String(err),
      });
      return { kind: "provider_error", retries };
    }

    const parsed = parseMemoryWriterEdits(raw);
    if (!parsed.ok) {
      repairError = parsed.error;
      if (attempt < MEMORY_WRITER_SCHEMA_REPAIR_ATTEMPTS) retries += 1;
      log({
        event: "memory.writer.schema_invalid",
        chatId: input.chatId,
        source: input.source,
        attempt,
        error: parsed.error,
      });
      continue;
    }

    const policyReason = rejectWriterEditsIfUnsafe(parsed.edits);
    if (policyReason !== null) {
      log({
        event: "memory.writer.policy_rejected",
        chatId: input.chatId,
        source: input.source,
        reason: policyReason,
      });
      // Policy violation is not schema-repairable — drop whole payload.
      return { kind: "policy_rejected", retries, reason: policyReason };
    }

    return { kind: "ok", edits: parsed.edits, retries };
  }
  log({
    event: "memory.writer.gave_up",
    chatId: input.chatId,
    source: input.source,
  });
  return { kind: "schema_invalid", retries };
}

function writerInputSizeFields(input: MemoryWriterInput): {
  readonly input_transcript_chars: number;
  readonly input_member_profile_chars: number;
  readonly input_chat_profile_chars: number;
  readonly input_today_notes_chars: number;
  readonly input_transcript_entries: number;
} {
  return {
    input_transcript_chars: input.transcript.reduce(
      (sum, e) => sum + e.text.length,
      0,
    ),
    input_member_profile_chars: input.memberProfileBody.length,
    input_chat_profile_chars: input.chatProfileBody.length,
    input_today_notes_chars: input.todayNotes.reduce(
      (sum, n) => sum + n.length,
      0,
    ),
    input_transcript_entries: input.transcript.length,
  };
}

function emitWriterCounter(fields: {
  readonly outcome: string;
  readonly chatId: string;
  readonly source: string;
  readonly latency_ms: number;
  readonly zero_edit: 0 | 1;
  readonly retries?: number;
  readonly member_edits?: number;
  readonly chat_profile_edit?: 0 | 1;
  readonly diary_note?: 0 | 1;
  readonly forget_queries?: number;
  readonly input_transcript_chars?: number;
  readonly input_member_profile_chars?: number;
  readonly input_chat_profile_chars?: number;
  readonly input_today_notes_chars?: number;
  readonly input_transcript_entries?: number;
}): void {
  counter("memory.writer", fields);
}

/**
 * Run one writer pass for a closed Session. Safe to call fire-and-forget:
 * failures log and never throw to the caller (T66.4).
 * T77.2 — emits `memory.writer` counter (outcome, latency, zero-edit, sizes).
 */
export async function runMemoryWriterPass(
  deps: MemoryWriterPassDeps,
  ctx: MemoryWriterCloseContext,
): Promise<void> {
  const log = deps.log ?? defaultLog;
  const started = Date.now();
  const base = { chatId: ctx.chatId, source: ctx.source };
  try {
    if (!transcriptHasMemberSpeech(ctx.transcript)) {
      log({
        event: "memory.writer.skipped",
        chatId: ctx.chatId,
        source: ctx.source,
        reason: "no_member_speech",
      });
      emitWriterCounter({
        ...base,
        outcome: "skipped_no_member_speech",
        latency_ms: Date.now() - started,
        zero_edit: 1,
      });
      return;
    }
    const nowMs = (deps.now?.() ?? new Date()).getTime();
    if (!underRateCap(ctx.chatId, nowMs)) {
      log({
        event: "memory.writer.skipped",
        chatId: ctx.chatId,
        source: ctx.source,
        reason: "rate_cap",
      });
      emitWriterCounter({
        ...base,
        outcome: "skipped_rate_cap",
        latency_ms: Date.now() - started,
        zero_edit: 1,
      });
      return;
    }
    bumpRateCap(ctx.chatId, nowMs);

    const input = buildMemoryWriterInput(deps.store, ctx);
    const sizes = writerInputSizeFields(input);
    const writer = deps.createWriter(ctx);
    const extracted = await extractWithRepair(writer, input, log);
    if (extracted.kind !== "ok") {
      emitWriterCounter({
        ...base,
        ...sizes,
        outcome: extracted.kind,
        latency_ms: Date.now() - started,
        zero_edit: 1,
        retries: extracted.retries,
      });
      return;
    }

    const edits = extracted.edits;
    if (isEmptyWriterEdits(edits)) {
      emitWriterCounter({
        ...base,
        ...sizes,
        outcome: "zero_edits",
        latency_ms: Date.now() - started,
        zero_edit: 1,
        retries: extracted.retries,
        member_edits: 0,
        chat_profile_edit: 0,
        diary_note: 0,
        forget_queries: 0,
      });
      return;
    }

    await applyMemoryWriterEdits(
      deps.store,
      ctx.chatId,
      ctx.dayKey,
      ctx.source,
      edits,
      log,
      input.speakerMemberId,
    );
    log({
      event: "memory.writer.applied",
      chatId: ctx.chatId,
      source: ctx.source,
      memberEdits: edits.memberEdits.length,
      chatProfile: edits.chatProfileBody != null,
      diaryNote: edits.diaryNote != null,
      forgetQueries: edits.forgetQueries?.length ?? 0,
    });
    emitWriterCounter({
      ...base,
      ...sizes,
      outcome: "ok",
      latency_ms: Date.now() - started,
      zero_edit: 0,
      retries: extracted.retries,
      member_edits: edits.memberEdits.length,
      chat_profile_edit: edits.chatProfileBody != null ? 1 : 0,
      diary_note: edits.diaryNote != null ? 1 : 0,
      forget_queries: edits.forgetQueries?.length ?? 0,
    });
  } catch (err) {
    log({
      event: "memory.writer.failed",
      chatId: ctx.chatId,
      source: ctx.source,
      error: err instanceof Error ? err.message : String(err),
    });
    emitWriterCounter({
      ...base,
      outcome: "failed",
      latency_ms: Date.now() - started,
      zero_edit: 1,
    });
  }
}

/**
 * Schedule a writer pass without blocking Session close (T66.4). Tracks
 * the promise for SIGTERM drain (T66.9).
 */
export function scheduleMemoryWriterPass(
  deps: MemoryWriterPassDeps,
  ctx: MemoryWriterCloseContext,
): void {
  const tracked = runMemoryWriterPass(deps, ctx).finally(() => {
    pendingWriters.delete(tracked);
  });
  pendingWriters.add(tracked);
}

/**
 * Build the `onIdleClose` hook for {@link import("./session.ts").SessionHub}.
 */
export function createMemoryWriterIdleClose(
  deps: MemoryWriterPassDeps,
): (
  chatId: string,
  transcript: readonly TranscriptEntry[],
  meta: { readonly source: string; readonly startedAt: number },
) => void {
  return (chatId, transcript, meta) => {
    const now = deps.now?.() ?? new Date();
    const settings = getOrCreateChat(deps.store, chatId);
    const dayKey = computeDayKey(settings, now);
    scheduleMemoryWriterPass(deps, {
      chatId,
      source: meta.source,
      dayKey,
      transcript,
    });
  };
}

/**
 * T66.3 — production writer factory. Same `MODEL_ID` provider as turns;
 * own prompt, structured output, low temperature, no tools.
 */
export function createProductionMemoryWriterFactory(deps: {
  readonly model: MastraModelConfig;
}): CreateMemoryWriter {
  return () => {
    const agent = createSobriAgent({
      model: deps.model,
      instructions: MEMORY_WRITER_SYSTEM_PROMPT,
    });
    return {
      async extract(input, repairError) {
        const user = buildWriterUserPrompt(input);
        const prompt =
          repairError === undefined
            ? user
            : `${user}\n\n## Schema repair\nPrevious output failed validation:\n${repairError}\nReturn corrected JSON only.`;
        const result = await agent.generate(prompt, {
          structuredOutput: { schema: memoryWriterEditsSchema },
          modelSettings: { temperature: MEMORY_WRITER_TEMPERATURE },
        });
        // Prefer structured object; fall back to parsing text.
        const obj = (result as { object?: unknown }).object;
        if (obj !== undefined) return obj;
        const text = (result as { text?: string }).text ?? "";
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return text;
        }
      },
    };
  };
}
