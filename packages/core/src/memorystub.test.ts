/**
 * Phase 2 memory unstub (T69). Retires agent T59's "no memory" contract
 * deliberately, in one place — each Phase 1 guarantee becomes its
 * Phase 2 counterpart. See .scratch/memory/issues/11-unstub-integration.md,
 * spec/memory.md, ADR 0003 / ADR 0009.
 *
 * Individual slice/budget/writer tests live under T64–T68/T75–T77.
 * This file is the integration lock that used to prove absence.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { joinChecklist } from "./checklist.ts";
import { setCharacter } from "./character.ts";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import {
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
import {
  awaitPendingMemoryWriters,
  createMemoryWriterIdleClose,
  resetMemoryWriterStateForTests,
  type CreateMemoryWriter,
} from "./memorywriter.ts";
import { SessionHub, type TranscriptEntry } from "./session.ts";
import { buildTurnInstructions } from "./sessionturn.ts";
import {
  seedSameCalendarChat,
  useMigratedStore,
} from "./test-helpers.ts";
import { createSobriTools } from "./tools.ts";
import { TOOL_AUTHORITY_POLICY } from "./turnpolicy.ts";
import { buildTurnMemoryInjection } from "./turninjection.ts";

afterEach(() => {
  resetChatMemoryLocksForTests();
  resetMemoryWriterStateForTests();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("T69.1 / T69.6 — tool registry: recall read, no memory write", () => {
  const { freshStore } = useMigratedStore("memorystub-tools");

  test("conversational register has recall-diary; no Profile/Diary write", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store, { chatId: "chat-1", kind: "message" });
    const ids = Object.values(tools).map((tool) => tool.id);

    expect(ids).toContain("recall-diary");
    for (const id of ids) {
      expect(id.toLowerCase()).not.toMatch(/profile|writer|append|write-/);
    }
    // Locked surface — any new tool must edit this list on purpose.
    expect(ids.sort()).toEqual(
      [
        "ask-with-options",
        "correct-check-in",
        "day-summary-facts",
        "full-stats",
        "get-settings",
        "join-checklist",
        "leave-checklist",
        "recall-diary",
        "record-check-in",
        "remove-from-checklist",
        "resolve-day",
        "update-settings",
      ].sort(),
    );
  });

  test("reminder and deadline omit recall — mid-Session still write-free", async () => {
    const store = await freshStore();
    for (const kind of ["reminder", "deadline"] as const) {
      const ids = Object.values(
        createSobriTools(store, { chatId: "chat-1", kind }),
      ).map((t) => t.id);
      expect(ids).not.toContain("recall-diary");
      for (const id of ids) {
        expect(id.toLowerCase()).not.toMatch(/profile|writer|append|write-/);
      }
    }
  });
});

describe("T69.1 — turn injection replaces empty stub", () => {
  const { freshStore } = useMigratedStore("memorystub-inject");

  test("empty store injects nothing; filled store injects in T64.5 order", async () => {
    const store = await freshStore();
    const event = {
      kind: "message" as const,
      chatId: "chat-1",
      memberId: "speaker",
      text: "как дела",
    };
    const now = new Date("2026-08-05T15:00:00+03:00");

    const empty = buildTurnInstructions(store, event, now);
    expect(empty).not.toContain("Профиль чата:");
    expect(empty).not.toContain("Профиль участника");
    expect(empty).not.toContain("Дневник (последние дни):");
    expect(empty).toContain(TOOL_AUTHORITY_POLICY);
    expect(empty).toContain("chatId: chat-1");

    setCharacter(store, "chat-1", "apollo");
    joinChecklist(store, "chat-1", "speaker");
    joinChecklist(store, "chat-1", "peer");
    await writeChatProfile(store, "chat-1", "тон: коротко");
    await writeMemberProfile(store, "chat-1", "speaker", "Серёга, на ты");
    await touchMemberTelegramIdentity(store, "chat-1", "peer", {
      displayName: "Лёха",
    });
    await appendDiaryNote(store, "chat-1", "2026-08-04", "суд завтра");

    const transcript: TranscriptEntry[] = [
      { role: "member", memberId: "speaker", text: "вчера ок", at: 1 },
      { role: "sobri", text: "Хорошо.", at: 2 },
    ];
    const filled = buildTurnInstructions(store, event, now, { transcript });

    const chatProfileAt = filled.indexOf("Профиль чата:");
    const speakerAt = filled.indexOf("Профиль участника (говорящий):");
    const rosterAt = filled.indexOf("Участники Чек-листа:");
    const digestAt = filled.indexOf("Дневник (последние дни):");
    const historyAt = filled.indexOf("Недавний разговор:");
    expect(chatProfileAt).toBeGreaterThanOrEqual(0);
    expect(speakerAt).toBeGreaterThan(chatProfileAt);
    expect(rosterAt).toBeGreaterThan(speakerAt);
    expect(digestAt).toBeGreaterThan(rosterAt);
    expect(historyAt).toBeGreaterThan(digestAt);
    expect(filled).toContain("2026-08-04");
    expect(filled).toContain("Серёга, на ты");
    expect(filled).toContain("суд завтра");
  });

  test("injected slices stay inside per-slice budgets", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-1");
    joinChecklist(store, "chat-1", "speaker");
    await writeChatProfile(store, "chat-1", "чат ".repeat(20));
    await writeMemberProfile(store, "chat-1", "speaker", "я ".repeat(40));
    await appendDiaryNote(store, "chat-1", "2026-08-04", "день ".repeat(30));

    const blocks = buildTurnMemoryInjection({
      store,
      chatId: "chat-1",
      memberId: "speaker",
      todayKey: "2026-08-05",
      kind: "message",
      transcript: [
        { role: "member", memberId: "speaker", text: "hi", at: 1 },
        { role: "sobri", text: "ok", at: 2 },
      ],
    });

    const byPrefix = (prefix: string) =>
      blocks.find((b) => b.startsWith(prefix)) ?? "";
    expect(byPrefix("Профиль чата:").length).toBeLessThanOrEqual(
      "Профиль чата:\n".length + CHAT_PROFILE_BUDGET_CHARS + 50,
    );
    expect(byPrefix("Профиль участника").length).toBeLessThanOrEqual(
      "Профиль участника (говорящий):\n".length +
        MEMBER_PROFILE_BUDGET_CHARS +
        50,
    );
    expect(byPrefix("Дневник").length).toBeLessThanOrEqual(DIGEST_BUDGET_CHARS);
    expect(byPrefix("Недавний разговор:").length).toBeLessThanOrEqual(
      "Недавний разговор:\n".length + SESSION_HISTORY_BUDGET_CHARS + 20,
    );
    // Soft roster budget — one peer line when present.
    const roster = byPrefix("Участники Чек-листа:");
    if (roster !== "") {
      expect(roster.length).toBeLessThanOrEqual(
        "Участники Чек-листа:\n".length + ROSTER_PER_MEMBER_BUDGET_CHARS * 4,
      );
    }
  });
});

describe("T69.1 — persistence narration still forbidden (T76 carve-out)", () => {
  test("peer foundation forbids «я сохранила»; forget ack is the carve-out", () => {
    expect(SOBRI_PEER_FOUNDATION).toContain("я сохранила");
    expect(SOBRI_PEER_FOUNDATION).toMatch(/забудь|забыли/i);
    expect(SOBRI_PEER_FOUNDATION).toContain("T76");
  });
});

describe("T69.1 — writer is sole automatic write path on idle close", () => {
  const { freshStore } = useMigratedStore("memorystub-idle");

  test("failing writer still closes Session and logs", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-err");
    const logs: Record<string, unknown>[] = [];
    const failing: CreateMemoryWriter = () => ({
      async extract() {
        throw new Error("boom");
      },
    });
    const hub = new SessionHub({
      idleTimeoutMs: 20,
      onIdleClose: createMemoryWriterIdleClose({
        store,
        createWriter: failing,
        log: (line) => {
          logs.push(line);
        },
      }),
    });
    hub.getOrStart("chat-err");
    hub.appendTranscript("chat-err", {
      role: "member",
      memberId: "m1",
      text: "привет",
      at: Date.now(),
    });
    await sleep(60);
    expect(hub.size).toBe(0);
    await awaitPendingMemoryWriters(2_000);
    expect(logs.some((l) => l.event === "memory.writer.extract_failed")).toBe(
      true,
    );
  });
});
