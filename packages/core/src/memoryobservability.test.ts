/**
 * T77 — memory observability counters.
 * Seams: counter sink, runMemoryWriterPass, applyMemoryWriterEdits /
 * caps, buildTurnMemoryInjection, recallDiary.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { setCounterEmitForTests } from "./counter.ts";
import { resetChatMemoryLocksForTests } from "./memory.ts";
import {
  awaitPendingMemoryWriters,
  resetMemoryWriterStateForTests,
  runMemoryWriterPass,
  scheduleMemoryWriterPass,
  type CreateMemoryWriter,
  type MemoryWriterPassDeps,
} from "./memorywriter.ts";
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

  test("schema_invalid and dropped_on_exit counters", async () => {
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
