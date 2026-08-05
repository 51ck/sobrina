/**
 * Phase 2 memory unstub (T69). Retires agent T59's "no memory" contract
 * deliberately, in one place — each Phase 1 guarantee becomes its
 * Phase 2 counterpart. See .scratch/memory/issues/11-unstub-integration.md,
 * spec/memory.md, ADR 0003 / ADR 0009.
 *
 * Slice/budget unit detail stays in T64–T68 suites; this file locks the
 * Phase 2 counterparts of the old T59 absence contract.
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

  test("default SessionHub (no onIdleClose) still closes cleanly on idle", async () => {
    const hub = new SessionHub({ idleTimeoutMs: 20 });
    hub.getOrStart("chat-noop");
    expect(hub.size).toBe(1);
    await sleep(50);
    expect(hub.size).toBe(0);
  });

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
