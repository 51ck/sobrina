/**
 * Turn memory injection (T64.2–T64.7). See
 * .scratch/memory/issues/03-turn-injection-budget.md.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { joinChecklist } from "./checklist.ts";
import { setCharacter } from "./character.ts";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import {
  setMemberGender,
  touchMemberTelegramIdentity,
} from "./memberidentity.ts";
import {
  appendDiaryNote,
  resetChatMemoryLocksForTests,
  writeChatProfile,
  writeMemberProfile,
} from "./memory.ts";
import {
  CHAT_PROFILE_BUDGET_CHARS,
  DIGEST_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
  ROSTER_PER_MEMBER_BUDGET_CHARS,
  SESSION_HISTORY_BUDGET_CHARS,
} from "./memorybudget.ts";
import type { TranscriptEntry } from "./session.ts";
import { buildTurnInstructions } from "./sessionturn.ts";
import { useMigratedStore } from "./test-helpers.ts";
import { TOOL_AUTHORITY_POLICY } from "./turnpolicy.ts";
import {
  buildDiaryDigest,
  buildRosterBlock,
  buildSessionHistoryBlock,
  buildTurnMemoryInjection,
  formatDiaryDayBlock,
  listDigestCandidateDays,
} from "./turninjection.ts";

describe("T64.2 — derived digest, clock-free", () => {
  const { freshStore } = useMigratedStore("turn-inject-digest");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("joins notes in seq order and carries Day keys", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "утро");
    await appendDiaryNote(store, "chat-1", "2026-08-01", "вечер");
    await appendDiaryNote(store, "chat-1", "2026-08-03", "суд");

    const days = listDigestCandidateDays(store, "chat-1", "2026-08-05");
    expect(days.map((d) => d.dayKey)).toEqual(["2026-08-03", "2026-08-01"]);

    const digest = buildDiaryDigest(days);
    expect(digest).toContain("## 2026-08-01");
    expect(digest).toContain("## 2026-08-03");
    expect(digest.indexOf("2026-08-01")).toBeLessThan(
      digest.indexOf("2026-08-03"),
    );
    expect(digest).toContain("утро\nвечер");
    expect(digest).toContain("суд");
  });

  test("ignores Days after todayKey — no wall clock", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "past");
    await appendDiaryNote(store, "chat-1", "2026-08-10", "future-keyed");

    const days = listDigestCandidateDays(store, "chat-1", "2026-08-05");
    expect(days.map((d) => d.dayKey)).toEqual(["2026-08-01"]);
    expect(buildDiaryDigest(days)).not.toContain("future-keyed");
  });

  test("byte-identical across two calls on unchanged state", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-02", "факт");
    const a = buildDiaryDigest(
      listDigestCandidateDays(store, "chat-1", "2026-08-05"),
    );
    const b = buildDiaryDigest(
      listDigestCandidateDays(store, "chat-1", "2026-08-05"),
    );
    expect(a).toBe(b);
    expect(a).not.toBe("");
  });
});

describe("T64.4 — oldest-first Day truncation; Profiles never chopped", () => {
  const { freshStore } = useMigratedStore("turn-inject-trunc");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("over-budget digest drops whole oldest Days", () => {
    const day = (key: string, body: string) => ({
      dayKey: key,
      notes: [
        {
          chatId: "c",
          dayKey: key,
          seq: 1,
          body,
          bodyChars: body.length,
          revision: 1,
          source: null,
          createdAt: "",
          updatedAt: "",
        },
      ],
    });
    // Newest first. Tiny budget keeps only the newest Day.
    const newest = day("2026-08-05", "новый факт достаточно длинный");
    const mid = day("2026-08-04", "середина тоже длинная строка");
    const oldest = day("2026-08-03", "старый день который должен уйти");
    const header = "Дневник (последние дни):\n";
    const newestBlock = formatDiaryDayBlock(newest);
    const budget = header.length + newestBlock.length + 10;

    const digest = buildDiaryDigest([newest, mid, oldest], budget);
    expect(digest).toContain("2026-08-05");
    expect(digest).toContain("новый факт");
    expect(digest).not.toContain("2026-08-03");
    expect(digest).not.toContain("старый день");
    // Never a partial Day — either the whole newest block or nothing of it.
    expect(digest).toContain(newestBlock);
  });

  test("over-cap Profile injects in full and logs truncated", async () => {
    const store = await freshStore();
    const fat = "X".repeat(MEMBER_PROFILE_BUDGET_CHARS + 40);
    await writeMemberProfile(store, "chat-1", "speaker", fat);

    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const blocks = buildTurnMemoryInjection({
        store,
        chatId: "chat-1",
        memberId: "speaker",
        todayKey: "2026-08-05",
        kind: "message",
      });
      const joined = blocks.join("\n");
      expect(joined).toContain(fat);
      expect(warnings.some((w) => w.includes("memory.injection.truncated"))).toBe(
        true,
      );
      expect(warnings.some((w) => w.includes("member_profile"))).toBe(true);
    } finally {
      console.warn = original;
    }
    // Budget constant still the documented one — silence unused import worry.
    expect(DIGEST_BUDGET_CHARS).toBeGreaterThan(0);
  });
});

describe("T64.3 — speaker Profile + roster + Chat Profile + history", () => {
  const { freshStore } = useMigratedStore("turn-inject-slices");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("speaker Profile and Chat Profile inject; peer Profile body does not", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "speaker");
    joinChecklist(store, "chat-1", "peer");
    await writeMemberProfile(store, "chat-1", "speaker", "спикер: суд 14-го");
    await writeMemberProfile(
      store,
      "chat-1",
      "peer",
      "секрет пира: триггер — пятница",
    );
    await writeChatProfile(store, "chat-1", "шутят про баню");
    await touchMemberTelegramIdentity(store, "chat-1", "peer", {
      displayName: "Аня",
    });
    await setMemberGender(store, "chat-1", "peer", "female");

    const blocks = buildTurnMemoryInjection({
      store,
      chatId: "chat-1",
      memberId: "speaker",
      todayKey: "2026-08-05",
      kind: "message",
    });
    const joined = blocks.join("\n\n");
    expect(joined).toContain("Профиль чата:");
    expect(joined).toContain("шутят про баню");
    expect(joined).toContain("Профиль участника (говорящий):");
    expect(joined).toContain("спикер: суд 14-го");
    expect(joined).not.toContain("секрет пира");
    expect(joined).toContain("Участники Чек-листа:");
    expect(joined).toContain("Аня — женский род");
    // Speaker filtered out of roster.
    expect(buildRosterBlock(store, "chat-1", "speaker")).not.toContain(
      "speaker",
    );
  });

  test("Session history injects from T73 buffer and de-dupes current turn", () => {
    const transcript: TranscriptEntry[] = [
      { role: "member", memberId: "m1", text: "вчера держался", at: 1 },
      { role: "sobri", text: "Ок, слышу.", at: 2 },
      { role: "member", memberId: "m1", text: "а сегодня тоже", at: 3 },
    ];
    const block = buildSessionHistoryBlock(transcript, {
      memberId: "m1",
      text: "а сегодня тоже",
    });
    expect(block).toContain("Недавний разговор:");
    expect(block).toContain("m1: вчера держался");
    expect(block).toContain("Sobri: Ок, слышу.");
    expect(block).not.toContain("а сегодня тоже");
  });
});

describe("T64.5 / T64.7 — assembly order, empty omit, golden prompt", () => {
  const { freshStore } = useMigratedStore("turn-inject-golden");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("empty memory injects nothing — same shape as pre-memory prompt", async () => {
    const store = await freshStore();
    const event = {
      kind: "message" as const,
      chatId: "chat-1",
      memberId: "m1",
      text: "привет",
    };
    const now = new Date("2026-08-05T12:00:00+03:00");
    const instructions = buildTurnInstructions(store, event, now);
    expect(instructions).not.toContain("Профиль чата:");
    expect(instructions).not.toContain("Профиль участника");
    // Injection header only — policy text may mention diary/recall in prose.
    expect(instructions).not.toContain("Дневник (последние дни):");
    expect(instructions).not.toContain("Участники Чек-листа:");
    expect(instructions).not.toContain("Недавний разговор:");
    expect(instructions).toContain(TOOL_AUTHORITY_POLICY);
    expect(instructions).toContain("chatId: chat-1");
  });

  test("fixed order + byte-identical across two calls", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "apollo");
    joinChecklist(store, "chat-1", "speaker");
    joinChecklist(store, "chat-1", "peer");
    await writeChatProfile(store, "chat-1", "тон: коротко");
    await writeMemberProfile(store, "chat-1", "speaker", "цель: 90 дней");
    await writeMemberProfile(store, "chat-1", "peer", "НЕ ДОЛЖНО ПОПАСТЬ");
    await touchMemberTelegramIdentity(store, "chat-1", "peer", {
      displayName: "Лёха",
    });
    await appendDiaryNote(store, "chat-1", "2026-08-04", "Лёха молчал");

    const event = {
      kind: "message" as const,
      chatId: "chat-1",
      memberId: "speaker",
      text: "как дела",
    };
    const now = new Date("2026-08-05T15:00:00+03:00");
    const transcript: TranscriptEntry[] = [
      { role: "member", memberId: "speaker", text: "вчера ок", at: 1 },
      { role: "sobri", text: "Хорошо.", at: 2 },
    ];

    const a = buildTurnInstructions(store, event, now, { transcript });
    const b = buildTurnInstructions(store, event, now, { transcript });
    expect(a).toBe(b);

    const characterAt = a.indexOf(SOBRI_PEER_FOUNDATION);
    const policyAt = a.indexOf(TOOL_AUTHORITY_POLICY);
    const chatProfileAt = a.indexOf("Профиль чата:");
    const speakerAt = a.indexOf("Профиль участника (говорящий):");
    const rosterAt = a.indexOf("Участники Чек-листа:");
    const digestAt = a.indexOf("Дневник (последние дни):");
    const historyAt = a.indexOf("Недавний разговор:");
    const contextAt = a.indexOf("chatId: chat-1");

    expect(characterAt).toBeGreaterThanOrEqual(0);
    expect(policyAt).toBeGreaterThan(characterAt);
    expect(chatProfileAt).toBeGreaterThan(policyAt);
    expect(speakerAt).toBeGreaterThan(chatProfileAt);
    expect(rosterAt).toBeGreaterThan(speakerAt);
    expect(digestAt).toBeGreaterThan(rosterAt);
    expect(historyAt).toBeGreaterThan(digestAt);
    expect(contextAt).toBeGreaterThan(historyAt);

    expect(a).toContain("2026-08-04");
    expect(a).toContain("цель: 90 дней");
    expect(a).not.toContain("НЕ ДОЛЖНО ПОПАСТЬ");
  });
});

describe("T64.7 — total budget across slices", () => {
  const { freshStore } = useMigratedStore("turn-inject-total");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("injected memory chars stay within the sum of per-slice budgets", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "speaker");
    joinChecklist(store, "chat-1", "peer");
    await writeChatProfile(store, "chat-1", "чат ".repeat(20));
    await writeMemberProfile(store, "chat-1", "speaker", "я ".repeat(40));
    await touchMemberTelegramIdentity(store, "chat-1", "peer", {
      displayName: "Аня",
    });
    await setMemberGender(store, "chat-1", "peer", "female");
    for (let i = 1; i <= 5; i++) {
      await appendDiaryNote(
        store,
        "chat-1",
        `2026-08-0${String(i)}`,
        `день ${String(i)} `.repeat(30),
      );
    }
    const transcript: TranscriptEntry[] = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? ("member" as const) : ("sobri" as const),
      ...(i % 2 === 0 ? { memberId: "speaker" } : {}),
      text: `реплика ${String(i)} `.repeat(20),
      at: i,
    }));

    const blocks = buildTurnMemoryInjection({
      store,
      chatId: "chat-1",
      memberId: "speaker",
      todayKey: "2026-08-05",
      kind: "message",
      transcript,
      turnText: "новый ход",
    });
    const totalChars = blocks.reduce((n, b) => n + b.length, 0);
    const ceiling =
      CHAT_PROFILE_BUDGET_CHARS +
      MEMBER_PROFILE_BUDGET_CHARS +
      ROSTER_PER_MEMBER_BUDGET_CHARS +
      DIGEST_BUDGET_CHARS +
      SESSION_HISTORY_BUDGET_CHARS +
      // Headers / separators are small; Profiles may log-over but still
      // inject in full — allow one Profile overage in the ceiling.
      MEMBER_PROFILE_BUDGET_CHARS;
    expect(totalChars).toBeLessThanOrEqual(ceiling);
    // Digest itself must respect its own budget (Profiles may overshoot).
    const digest = blocks.find((b) => b.startsWith("Дневник"));
    if (digest !== undefined) {
      expect(digest.length).toBeLessThanOrEqual(DIGEST_BUDGET_CHARS + 1);
    }
  });
});

describe("T64.6 — Reminder / Deadline get no Diary", () => {
  const { freshStore } = useMigratedStore("turn-inject-gating");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("reminder and deadline omit digest even when Diary exists", async () => {
    const store = await freshStore();
    await writeChatProfile(store, "chat-1", "чат-профиль");
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-08-04",
      "Аня держится, хоть у неё суд",
    );

    for (const kind of ["reminder", "deadline"] as const) {
      const blocks = buildTurnMemoryInjection({
        store,
        chatId: "chat-1",
        todayKey: "2026-08-05",
        kind,
      });
      const joined = blocks.join("\n");
      expect(joined).toContain("чат-профиль");
      expect(joined).not.toContain("Дневник");
      expect(joined).not.toContain("Аня держится");
      expect(joined).not.toContain("суд");
    }

    const messageBlocks = buildTurnMemoryInjection({
      store,
      chatId: "chat-1",
      todayKey: "2026-08-05",
      kind: "message",
    });
    expect(messageBlocks.join("\n")).toContain("Аня держится");
  });
});
