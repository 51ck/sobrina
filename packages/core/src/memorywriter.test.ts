/**
 * T66.10 — memory writer pass with a fake writer (no network).
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendDiaryNote,
  getChatProfile,
  getMemberProfile,
  readDiaryDay,
  resetChatMemoryLocksForTests,
  writeMemberProfile,
} from "./memory.ts";
import {
  CHARS_PER_TOKEN,
  DIARY_DAY_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
  estimateTokens,
} from "./memorybudget.ts";
import { getMemberIdentity } from "./memberidentity.ts";
import {
  applyMemoryWriterEdits,
  buildMemoryWriterInput,
  createMemoryWriterIdleClose,
  isEmptyWriterEdits,
  MEMORY_WRITER_MAX_PASSES_PER_DAY,
  parseMemoryWriterEdits,
  rejectWriterEditsIfUnsafe,
  resetMemoryWriterStateForTests,
  runMemoryWriterPass,
  scheduleMemoryWriterPass,
  transcriptHasMemberSpeech,
  type CreateMemoryWriter,
  type MemoryWriterEdits,
  type MemoryWriterPassDeps,
} from "./memorywriter.ts";
import { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";
import {
  SessionHub,
  type TranscriptEntry,
} from "./session.ts";
import {
  seedSameCalendarChat,
  useMigratedStore,
} from "./test-helpers.ts";
import { createSobriTools } from "./tools.ts";

afterEach(() => {
  resetChatMemoryLocksForTests();
  resetMemoryWriterStateForTests();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function memberLine(
  memberId: string,
  text: string,
  at = Date.now(),
): TranscriptEntry {
  return { role: "member", memberId, text, at };
}

function sobriLine(text: string, at = Date.now()): TranscriptEntry {
  return { role: "sobri", text, at };
}

function fakeWriter(
  edits: MemoryWriterEdits | unknown | (() => unknown),
): CreateMemoryWriter {
  return () => ({
    async extract() {
      return typeof edits === "function" ? edits() : edits;
    },
  });
}

function failingWriter(message: string): CreateMemoryWriter {
  return () => ({
    async extract() {
      throw new Error(message);
    },
  });
}

function repairWriter(): CreateMemoryWriter {
  let calls = 0;
  return () => ({
    async extract(_input, repairError) {
      calls += 1;
      if (calls === 1) return { not: "valid" };
      expect(repairError).toBeDefined();
      return {
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "починили схему",
      } satisfies MemoryWriterEdits;
    },
  });
}

describe("T66.1 — writer prompt voice", () => {
  test("archivist prompt is third-person gender-neutral about Sobri", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("третье лицо");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("открыто: спросить у Ани");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("я обещала");
    // T65.4 — lore pointers so recall can fire on older threads.
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("## указатели");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("с 2026-03");
  });
});

describe("T66.2 — schema + whole-payload policy reject", () => {
  test("zero edits is empty", () => {
    expect(
      isEmptyWriterEdits({
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: null,
      }),
    ).toBe(true);
  });

  test("malformed output fails parse", () => {
    const parsed = parseMemoryWriterEdits({ memberEdits: "nope" });
    expect(parsed.ok).toBe(false);
  });

  test("policy-violating payload rejected whole", () => {
    expect(
      rejectWriterEditsIfUnsafe({
        memberEdits: [{ memberId: "m1", body: "цель: 90 дней" }],
        chatProfileBody: "нормальный тон",
        diaryNote: "стрик 5",
      }),
    ).toBe("policy_violation");
  });

  test("first-person Sobri rejected", () => {
    expect(
      rejectWriterEditsIfUnsafe({
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "я обещала спросить у Ани",
      }),
    ).toBe("first_person_sobri");
    expect(
      rejectWriterEditsIfUnsafe({
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "я отвечу завтра",
      }),
    ).toBe("first_person_sobri");
  });
});

describe("T66.5 / T66.7 — input window and skip guards", () => {
  const { freshStore } = useMigratedStore("writer-input");

  test("input never includes older days", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-1");
    await appendDiaryNote(store, "chat-1", "2020-01-01", "древнее");
    await appendDiaryNote(store, "chat-1", todayKey, "сегодняшнее");
    await writeMemberProfile(store, "chat-1", "m1", "профиль");

    const input = buildMemoryWriterInput(store, {
      chatId: "chat-1",
      source: "sess:chat-1:1",
      dayKey: todayKey,
      transcript: [memberLine("m1", "привет"), sobriLine("ок")],
    });

    expect(input.todayNotes).toEqual(["сегодняшнее"]);
    expect(input.todayNotes.join(" ")).not.toContain("древнее");
    expect(input.memberProfileBody).toBe("профиль");
  });

  test("skip when burst held no member speech", () => {
    expect(transcriptHasMemberSpeech([sobriLine("Отметимся?")])).toBe(false);
  });
});

describe("T66.4 / T66.6 / T66.8 / T66.10 — writer pass", () => {
  const { freshStore } = useMigratedStore("writer-pass");

  function deps(
    store: Awaited<ReturnType<typeof freshStore>>,
    createWriter: CreateMemoryWriter,
    logs: Record<string, unknown>[] = [],
  ): MemoryWriterPassDeps {
    return {
      store,
      createWriter,
      log: (line) => {
        logs.push(line);
      },
    };
  }

  test("zero-edit burst writes nothing", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-z");
    await runMemoryWriterPass(
      deps(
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
    expect(readDiaryDay(store, "chat-z", todayKey)).toEqual([]);
    expect(getMemberProfile(store, "m1")).toBeNull();
  });

  test("malformed output applied nowhere", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-bad");
    const logs: Record<string, unknown>[] = [];
    await runMemoryWriterPass(deps(store, fakeWriter({ nope: true }), logs), {
      chatId: "chat-bad",
      source: "sess:chat-bad:1",
      dayKey: todayKey,
      transcript: [memberLine("m1", "тяжёлый день")],
    });
    expect(readDiaryDay(store, "chat-bad", todayKey)).toEqual([]);
    expect(logs.some((l) => l.event === "memory.writer.gave_up")).toBe(true);
  });

  test("policy-violating payload rejected whole — Profile edit does not land alone", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-pol");
    await runMemoryWriterPass(
      deps(
        store,
        fakeWriter({
          memberEdits: [{ memberId: "m1", body: "хороший факт" }],
          chatProfileBody: null,
          diaryNote: "стрик 9",
        }),
      ),
      {
        chatId: "chat-pol",
        source: "sess:chat-pol:1",
        dayKey: todayKey,
        transcript: [memberLine("m1", "держись")],
      },
    );
    expect(getMemberProfile(store, "m1")).toBeNull();
    expect(readDiaryDay(store, "chat-pol", todayKey)).toEqual([]);
  });

  test("writer error still closes Session and logs", async () => {
    const store = await freshStore();
    const logs: Record<string, unknown>[] = [];
    let closed = false;
    const hub = new SessionHub({
      idleTimeoutMs: 20,
      onIdleClose: createMemoryWriterIdleClose(
        deps(store, failingWriter("boom"), logs),
      ),
    });
    hub.getOrStart("chat-err");
    hub.appendTranscript("chat-err", memberLine("m1", "привет"));
    await sleep(60);
    closed = hub.size === 0;
    expect(closed).toBe(true);
    // Let the scheduled writer settle.
    await sleep(20);
    expect(logs.some((l) => l.event === "memory.writer.extract_failed")).toBe(
      true,
    );
  });

  test("appended note leaves earlier notes byte-identical", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-app");
    await appendDiaryNote(store, "chat-app", todayKey, "утро", {
      source: "sess:old",
    });
    await runMemoryWriterPass(
      deps(
        store,
        fakeWriter({
          memberEdits: [],
          chatProfileBody: null,
          diaryNote: "вечер",
        }),
      ),
      {
        chatId: "chat-app",
        source: "sess:chat-app:2",
        dayKey: todayKey,
        transcript: [memberLine("m1", "ок")],
      },
    );
    const notes = readDiaryDay(store, "chat-app", todayKey);
    expect(notes.map((n) => n.body)).toEqual(["утро", "вечер"]);
    expect(notes[0]?.body).toBe("утро");
  });

  test("retry does not duplicate — source replaces own note", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-id");
    const source = "sess:chat-id:9";
    const d = deps(
      store,
      fakeWriter({
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "первая",
      }),
    );
    await runMemoryWriterPass(d, {
      chatId: "chat-id",
      source,
      dayKey: todayKey,
      transcript: [memberLine("m1", "а")],
    });
    // Second pass with same source (retry) — rate cap would block; apply
    // directly to assert store idempotency.
    await applyMemoryWriterEdits(store, "chat-id", todayKey, source, {
      memberEdits: [],
      chatProfileBody: null,
      diaryNote: "повтор",
    });
    const notes = readDiaryDay(store, "chat-id", todayKey);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.body).toBe("повтор");
    expect(notes[0]?.source).toBe(source);
  });

  test("turn arriving mid-writer does not lose the append", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-race");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const createWriter: CreateMemoryWriter = () => ({
      async extract() {
        await gate;
        return {
          memberEdits: [],
          chatProfileBody: null,
          diaryNote: "заметка после гонки",
        } satisfies MemoryWriterEdits;
      },
    });
    const logs: Record<string, unknown>[] = [];
    scheduleMemoryWriterPass(deps(store, createWriter, logs), {
      chatId: "chat-race",
      source: "sess:chat-race:1",
      dayKey: todayKey,
      transcript: [memberLine("m1", "слово")],
    });
    // Mid-writer: a new Session turn path would write memory under the
    // same chat lock — simulate with a Profile write.
    const mid = writeMemberProfile(store, "chat-race", "m2", "параллель");
    release();
    await mid;
    await sleep(30);
    expect(readDiaryDay(store, "chat-race", todayKey).map((n) => n.body)).toEqual(
      ["заметка после гонки"],
    );
    expect(getMemberProfile(store, "m2")?.body).toBe("параллель");
  });

  test("schema-repair retry then applies", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-fix");
    await runMemoryWriterPass(deps(store, repairWriter()), {
      chatId: "chat-fix",
      source: "sess:chat-fix:1",
      dayKey: todayKey,
      transcript: [memberLine("m1", "да")],
    });
    expect(readDiaryDay(store, "chat-fix", todayKey).map((n) => n.body)).toEqual(
      ["починили схему"],
    );
  });

  test("identity fields call through on apply", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-idty");
    await applyMemoryWriterEdits(store, "chat-idty", todayKey, "sess:1", {
      memberEdits: [
        {
          memberId: "m1",
          body: "Серёга, на ты",
          addressForm: "Серёга",
          gender: "male",
        },
      ],
      chatProfileBody: "шутят про баню",
      diaryNote: null,
    });
    expect(getMemberProfile(store, "m1")?.body).toBe("Серёга, на ты");
    expect(getMemberIdentity(store, "m1")?.addressForm).toBe("Серёга");
    expect(getMemberIdentity(store, "m1")?.gender).toBe("male");
    expect(getChatProfile(store, "chat-idty")?.body).toBe("шутят про баню");
  });

  test("rate cap skips after max passes per Day", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-cap");
    const logs: Record<string, unknown>[] = [];
    const d = deps(
      store,
      fakeWriter({
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "n",
      }),
      logs,
    );
    for (let i = 0; i < MEMORY_WRITER_MAX_PASSES_PER_DAY; i += 1) {
      await runMemoryWriterPass(d, {
        chatId: "chat-cap",
        source: `sess:chat-cap:${String(i)}`,
        dayKey: todayKey,
        transcript: [memberLine("m1", "x")],
      });
    }
    logs.length = 0;
    await runMemoryWriterPass(d, {
      chatId: "chat-cap",
      source: "sess:chat-cap:overflow",
      dayKey: todayKey,
      transcript: [memberLine("m1", "x")],
    });
    expect(logs.some((l) => l.reason === "rate_cap")).toBe(true);
  });
});

describe("T66.10 — no mid-Session memory write tool", () => {
  const { freshStore } = useMigratedStore("writer-tools");

  test("tool registry may recall but still has no memory write verb", async () => {
    const store = await freshStore();
    const ids = Object.values(
      createSobriTools(store, { chatId: "chat-1", kind: "message" }),
    ).map((t) => t.id);
    expect(ids).toContain("recall-diary");
    for (const id of ids) {
      expect(id.toLowerCase()).not.toMatch(/profile|writer|append|write-/);
    }
  });
});

describe("T68.5 — caps on writer apply path", () => {
  const { freshStore } = useMigratedStore("caps-apply");

  test("repeated Profile writes stay under MEMBER budget; newest fact survives", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-caps");
    const logs: Record<string, unknown>[] = [];
    const log = (line: Record<string, unknown>) => {
      logs.push(line);
    };

    let body = "база: держится";
    for (let i = 0; i < 12; i += 1) {
      body = `${body}\nфакт-${String(i)}: ${"п".repeat(80)}`;
      await applyMemoryWriterEdits(
        store,
        "chat-caps",
        "2026-08-05",
        `sess:chat-caps:${String(i)}`,
        {
          memberEdits: [{ memberId: "m1", body }],
          chatProfileBody: null,
          diaryNote: null,
        },
        log,
      );
    }

    const profile = getMemberProfile(store, "m1");
    expect(profile).not.toBeNull();
    expect(profile!.body.length).toBeLessThanOrEqual(MEMBER_PROFILE_BUDGET_CHARS);
    expect(profile!.body).toContain("факт-11");
    // Shared T64 estimator — persisted body fits injection budget.
    expect(estimateTokens(profile!.body)).toBeLessThanOrEqual(
      Math.ceil(MEMBER_PROFILE_BUDGET_CHARS / CHARS_PER_TOKEN),
    );
    // Never froze: every write applied something (no silent reject).
    expect(profile!.revision).toBeGreaterThanOrEqual(12);
  });

  test("Diary compaction of one Day does not touch neighbour Days", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-day");
    await appendDiaryNote(store, "chat-day", "2026-08-01", "сосед-утро", {
      source: "sess:old:1",
    });
    await appendDiaryNote(store, "chat-day", "2026-08-01", "сосед-вечер", {
      source: "sess:old:2",
    });

    const newest = "сегодняшний факт";
    await applyMemoryWriterEdits(
      store,
      "chat-day",
      "2026-08-05",
      "sess:chat-day:1",
      {
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "срыв и выпил " + "а".repeat(1200),
      },
      () => {},
    );
    await applyMemoryWriterEdits(
      store,
      "chat-day",
      "2026-08-05",
      "sess:chat-day:2",
      {
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "ещё сорвался " + "б".repeat(1200),
      },
      () => {},
    );
    await applyMemoryWriterEdits(
      store,
      "chat-day",
      "2026-08-05",
      "sess:chat-day:3",
      {
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: newest,
      },
      () => {},
    );

    const neighbour = readDiaryDay(store, "chat-day", "2026-08-01");
    expect(neighbour.map((n) => n.body)).toEqual([
      "сосед-утро",
      "сосед-вечер",
    ]);

    const today = readDiaryDay(store, "chat-day", "2026-08-05");
    expect(today[today.length - 1]!.body).toBe(newest);
    const todayChars = today.reduce((s, n) => s + n.body.length, 0);
    expect(todayChars).toBeLessThanOrEqual(DIARY_DAY_BUDGET_CHARS);
  });
});
