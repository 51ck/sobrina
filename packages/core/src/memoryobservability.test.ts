/**
 * T77 — memory observability counters.
 * Seams: counter sink, runMemoryWriterPass, applyMemoryWriterEdits /
 * caps, buildTurnMemoryInjection, recallDiary.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { setCounterEmitForTests } from "./counter.ts";
import {
  applyMemoryWriterEdits,
  awaitPendingMemoryWriters,
  resetMemoryWriterStateForTests,
  runMemoryWriterPass,
  scheduleMemoryWriterPass,
  type CreateMemoryWriter,
  type MemoryWriterPassDeps,
} from "./memorywriter.ts";
import {
  appendDiaryNote,
  resetChatMemoryLocksForTests,
  writeChatProfile,
  writeMemberProfile,
} from "./memory.ts";
import { MEMBER_PROFILE_BUDGET_CHARS } from "./memorybudget.ts";
import { recallDiary } from "./memoryrecall.ts";
import {
  buildTurnInstructions,
  cachedPromptTokensFromUsage,
} from "./sessionturn.ts";
import {
  seedSameCalendarChat,
  useMigratedStore,
} from "./test-helpers.ts";
import type { Store } from "./store.ts";
import type { TranscriptEntry } from "./session.ts";

afterEach(() => {
  setCounterEmitForTests(null);
  resetChatMemoryLocksForTests();
  resetMemoryWriterStateForTests();
});

function captureCounters(): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  setCounterEmitForTests((line) => {
    lines.push(line);
  });
  return lines;
}

function memberLine(memberId: string, text: string): TranscriptEntry {
  return { role: "member", memberId, text, at: Date.now() };
}

function fakeWriter(edits: unknown): CreateMemoryWriter {
  return () => ({
    extract: async () => edits,
  });
}

function writerDeps(
  store: Store,
  createWriter: CreateMemoryWriter,
): MemoryWriterPassDeps {
  return { store, createWriter };
}

describe("T77.2 — writer counters", () => {
  const { freshStore } = useMigratedStore("t77-writer");

  test("ok outcome + edit breakdown + input sizes; no prose fields", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-w");
    const prose = "Серёга держится после суда";
    const lines = captureCounters();

    await runMemoryWriterPass(
      writerDeps(
        store,
        fakeWriter({
          memberEdits: [{ memberId: "m1", body: prose }],
          chatProfileBody: null,
          diaryNote: "короткая заметка",
        }),
      ),
      {
        chatId: "chat-w",
        source: "sess:chat-w:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", "тяжёлый день после суда")],
      },
    );

    const writerLines = lines.filter((l) => l.counter === "memory.writer");
    expect(writerLines).toHaveLength(1);
    const c = writerLines[0]!;
    expect(c.outcome).toBe("ok");
    expect(c.zero_edit).toBe(0);
    expect(c.member_edits).toBe(1);
    expect(c.diary_note).toBe(1);
    expect(typeof c.latency_ms).toBe("number");
    expect(typeof c.input_transcript_chars).toBe("number");
    // No memory prose in any emitted field value.
    for (const v of Object.values(c)) {
      expect(String(v)).not.toContain(prose);
      expect(String(v)).not.toContain("короткая заметка");
      expect(String(v)).not.toContain("тяжёлый день");
    }
  });

  test("zero-edit and skipped-no-member-speech outcomes", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-z");
    const lines = captureCounters();

    await runMemoryWriterPass(
      writerDeps(
        store,
        fakeWriter({
          memberEdits: [],
          chatProfileBody: null,
          diaryNote: null,
        }),
      ),
      {
        chatId: "chat-z",
        source: "sess:chat-z:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", "привет")],
      },
    );
    await runMemoryWriterPass(
      writerDeps(store, fakeWriter({})),
      {
        chatId: "chat-z",
        source: "sess:chat-z:2",
        dayKey: todayKey,
        transcript: [{ role: "sobri", text: "Отметимся?", at: Date.now() }],
      },
    );

    const outcomes = lines
      .filter((l) => l.counter === "memory.writer")
      .map((l) => l.outcome);
    expect(outcomes).toContain("zero_edits");
    expect(outcomes).toContain("skipped_no_member_speech");
  });

  test("schema_invalid, provider_error, and dropped_on_exit counters", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-bad");
    const lines = captureCounters();

    await runMemoryWriterPass(
      writerDeps(store, fakeWriter({ nope: true })),
      {
        chatId: "chat-bad",
        source: "sess:chat-bad:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", "ok")],
      },
    );
    expect(
      lines.some(
        (l) =>
          l.counter === "memory.writer" && l.outcome === "schema_invalid",
      ),
    ).toBe(true);

    await runMemoryWriterPass(
      {
        store,
        createWriter: () => ({
          extract: async () => {
            throw new Error("provider down");
          },
        }),
      },
      {
        chatId: "chat-bad",
        source: "sess:chat-bad:2",
        dayKey: todayKey,
        transcript: [memberLine("m1", "ещё раз")],
      },
    );
    expect(
      lines.some(
        (l) =>
          l.counter === "memory.writer" && l.outcome === "provider_error",
      ),
    ).toBe(true);

    // Hang a pending writer past a tiny timeout → dropped_on_exit.
    scheduleMemoryWriterPass(
      {
        store,
        createWriter: () => ({
          extract: () => new Promise(() => {}),
        }),
      },
      {
        chatId: "chat-hang",
        source: "sess:chat-hang:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", "hang")],
      },
    );
    const drained = await awaitPendingMemoryWriters(5);
    expect(drained).toBe(false);
    expect(
      lines.some((l) => l.counter === "memory.writer.dropped_on_exit"),
    ).toBe(true);
  });
});

describe("T77.3 — cap counters", () => {
  const { freshStore } = useMigratedStore("t77-cap");

  test("profile and diary size samples; over_cap flagged; no body prose", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-cap");
    const fat = `факт-${"Я".repeat(MEMBER_PROFILE_BUDGET_CHARS + 80)}`;
    const lines = captureCounters();

    await applyMemoryWriterEdits(
      store,
      "chat-cap",
      todayKey,
      "sess:chat-cap:1",
      {
        forgetQueries: [],
        memberEdits: [{ memberId: "m1", body: fat }],
        chatProfileBody: null,
        diaryNote: "сегодня держался",
      },
    );

    const caps = lines.filter((l) => l.counter === "memory.cap");
    expect(caps.some((l) => l.kind === "member_profile")).toBe(true);
    expect(caps.some((l) => l.kind === "diary_day")).toBe(true);
    const profile = caps.find((l) => l.kind === "member_profile")!;
    expect(typeof profile.chars).toBe("number");
    expect(typeof profile.budget).toBe("number");
    expect(profile.over_cap === 0 || profile.over_cap === 1).toBe(true);
    for (const line of caps) {
      for (const v of Object.values(line)) {
        expect(String(v)).not.toContain(fat);
        expect(String(v)).not.toContain("сегодня держался");
      }
    }
  });

  test("under-budget write still emits a distribution sample", async () => {
    const store = await freshStore();
    await writeMemberProfile(store, "chat-u", "m1", "коротко");
    const { todayKey } = seedSameCalendarChat(store, "chat-u");
    const lines = captureCounters();

    await applyMemoryWriterEdits(
      store,
      "chat-u",
      todayKey,
      "src",
      {
        forgetQueries: [],
        memberEdits: [{ memberId: "m1", body: "коротко и ясно" }],
        chatProfileBody: null,
        diaryNote: null,
      },
    );

    const profile = lines.find(
      (l) => l.counter === "memory.cap" && l.kind === "member_profile",
    );
    expect(profile).toBeDefined();
    expect(profile!.over_cap).toBe(0);
    expect(profile!.chars).toBe("коротко и ясно".length);
  });
});

describe("T77.4 — injection counters", () => {
  const { freshStore } = useMigratedStore("t77-inject");

  test("per-slice sizes + truncation; prompt_chars; no prose", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-i");
    const secret = "секретный-профильный-текст-для-теста";
    const fat = secret + "Я".repeat(MEMBER_PROFILE_BUDGET_CHARS);
    await writeMemberProfile(store, "chat-i", "m1", fat);
    await writeChatProfile(store, "chat-i", "чат общий");
    await appendDiaryNote(store, "chat-i", "2026-08-05", "дневниковая строка");

    const lines = captureCounters();
    buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-i",
      memberId: "m1",
      text: "привет",
    });

    const slices = lines.filter((l) => l.counter === "memory.injection.slice");
    expect(slices.some((l) => l.slice === "member_profile")).toBe(true);
    expect(slices.some((l) => l.slice === "chat_profile")).toBe(true);
    expect(slices.some((l) => l.slice === "digest")).toBe(true);
    const member = slices.find((l) => l.slice === "member_profile")!;
    expect(member.truncated).toBe(1);
    expect(typeof member.chars).toBe("number");

    const turn = lines.find((l) => l.counter === "memory.injection");
    expect(turn).toBeDefined();
    expect(typeof turn!.prompt_chars).toBe("number");
    expect((turn!.prompt_chars as number) > 0).toBe(true);

    for (const line of [...slices, turn!]) {
      for (const v of Object.values(line)) {
        expect(String(v)).not.toContain(secret);
        expect(String(v)).not.toContain("дневниковая");
      }
    }
  });

  test("cachedPromptTokensFromUsage reads provider fields when present", () => {
    expect(cachedPromptTokensFromUsage(undefined)).toBeNull();
    expect(cachedPromptTokensFromUsage({ promptTokens: 10 })).toBeNull();
    expect(cachedPromptTokensFromUsage({ cachedInputTokens: 42 })).toBe(42);
    expect(
      cachedPromptTokensFromUsage({
        promptTokensDetails: { cachedTokens: 7 },
      }),
    ).toBe(7);
  });
});

describe("T77.5 — recall counters", () => {
  const { freshStore } = useMigratedStore("t77-recall");

  test("hit and empty rates; never logs query/excerpt prose", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-r");
    const body = "на суде держался спокойно";
    await appendDiaryNote(store, "chat-r", "2026-08-01", body);

    const lines = captureCounters();
    const hit = recallDiary(store, "chat-r", "на суде");
    expect(hit.empty).toBe(false);
    const miss = recallDiary(store, "chat-r", "космонавт");
    expect(miss.empty).toBe(true);

    const recalls = lines.filter((l) => l.counter === "memory.recall");
    expect(recalls).toHaveLength(2);
    expect(recalls[0]!.empty).toBe(0);
    expect(recalls[0]!.result_count).toBeGreaterThan(0);
    expect(recalls[1]!.empty).toBe(1);
    expect(recalls[1]!.result_count).toBe(0);
    for (const line of recalls) {
      expect(typeof line.latency_ms).toBe("number");
      for (const v of Object.values(line)) {
        expect(String(v)).not.toContain(body);
        expect(String(v)).not.toContain("суде");
        expect(String(v)).not.toContain("космонавт");
      }
    }
  });
});

/** Unique markers that must never appear in counter field values. */
const PROSE_MARKERS = [
  "ПРОЗА-ПРОФИЛЬ-УНИКАЛЬНАЯ",
  "ПРОЗА-ДНЕВНИК-УНИКАЛЬНАЯ",
  "ПРОЗА-ТРАНСКРИПТ-УНИКАЛЬНАЯ",
  "ПРОЗА-ЗАПРОС-УНИКАЛЬНАЯ",
] as const;

function assertNoMemoryProse(lines: readonly Record<string, unknown>[]): void {
  for (const line of lines) {
    expect(line.counter).toBeDefined();
    for (const [key, value] of Object.entries(line)) {
      if (key === "counter") continue;
      const asText = String(value);
      for (const marker of PROSE_MARKERS) {
        expect(asText).not.toContain(marker);
      }
    }
  }
}

describe("T77.6 — counters on each path; no memory prose", () => {
  const { freshStore } = useMigratedStore("t77-all");

  test("writer + cap + injection + recall all emit; fields are metrics only", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-all");
    const profileProse = PROSE_MARKERS[0];
    const diaryProse = PROSE_MARKERS[1];
    const transcriptProse = PROSE_MARKERS[2];
    const recallQuery = PROSE_MARKERS[3];

    await writeMemberProfile(store, "chat-all", "m1", profileProse);
    await appendDiaryNote(store, "chat-all", todayKey, diaryProse);

    const lines = captureCounters();

    await runMemoryWriterPass(
      writerDeps(
        store,
        fakeWriter({
          memberEdits: [{ memberId: "m1", body: `${profileProse} ещё` }],
          chatProfileBody: null,
          diaryNote: `${diaryProse} ещё`,
        }),
      ),
      {
        chatId: "chat-all",
        source: "sess:chat-all:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", transcriptProse)],
      },
    );

    buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-all",
      memberId: "m1",
      text: transcriptProse,
    });

    recallDiary(store, "chat-all", recallQuery);

    const names = new Set(lines.map((l) => l.counter));
    expect(names.has("memory.writer")).toBe(true);
    expect(names.has("memory.cap")).toBe(true);
    expect(names.has("memory.injection")).toBe(true);
    expect(names.has("memory.injection.slice")).toBe(true);
    expect(names.has("memory.recall")).toBe(true);

    assertNoMemoryProse(lines);
  });
});
