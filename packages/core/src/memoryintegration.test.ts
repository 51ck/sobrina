/**
 * T69.3–T69.5 — end-to-end memory paths over a real store (fake
 * model/writer). See .scratch/memory/issues/11-unstub-integration.md,
 * ADR 0009, spec/session.md.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendDiaryNote,
  getChatProfile,
  getMemberProfile,
  readDiaryDay,
  resetChatMemoryLocksForTests,
  writeChatProfile,
  writeMemberProfile,
} from "./memory.ts";
import {
  awaitPendingMemoryWriters,
  createMemoryWriterIdleClose,
  resetMemoryWriterStateForTests,
  type CreateMemoryWriter,
  type MemoryWriterEdits,
} from "./memorywriter.ts";
import { migrate } from "./migrate.ts";
import { SessionHub } from "./session.ts";
import {
  buildTurnInstructions,
  createMessageTurnRunner,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { openStore } from "./store.ts";
import {
  seedSameCalendarChat,
  useMigratedStore,
} from "./test-helpers.ts";
import { buildTurnMemoryInjection } from "./turninjection.ts";

afterEach(() => {
  resetChatMemoryLocksForTests();
  resetMemoryWriterStateForTests();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const fakeAgent = (text: string) => (): SessionTurnAgent => ({
  async generate() {
    return { text };
  },
});

function fakeWriter(edits: MemoryWriterEdits): CreateMemoryWriter {
  return () => ({
    async extract() {
      return edits;
    },
  });
}

describe("T69.3 — message → reply → idle close → writer → next Session", () => {
  const { freshStore } = useMigratedStore("memory-e2e");

  test("writer edit from closed Session injects into the next Session", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, "chat-a");
    const memberId = "m-sergei";
    const diaryBody = "Серёга сказал про суд в пятницу";
    const profileBody = "Серёга, на ты. Ждёт суд в пятницу.";
    const chatBody = "В чате коротко и без нравоучений";

    const hub = new SessionHub({
      idleTimeoutMs: 20,
      onIdleClose: createMemoryWriterIdleClose({
        store,
        createWriter: fakeWriter({
          memberEdits: [{ memberId, body: profileBody }],
          chatProfileBody: chatBody,
          diaryNote: diaryBody,
        }),
      }),
    });

    hub.getOrStart("chat-a");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("Держись."),
      recorder: hub,
      readTranscript: (chatId) => hub.readTranscript(chatId),
    });

    const reply = await runSessionTurn({
      chatId: "chat-a",
      memberId,
      text: "в пятницу суд, страшно",
    });
    expect(reply.text).toBe("Держись.");
    expect(hub.readTranscript("chat-a").map((r) => r.role)).toEqual([
      "member",
      "sobri",
    ]);

    await sleep(60);
    expect(hub.size).toBe(0);
    await awaitPendingMemoryWriters(2_000);

    expect(getMemberProfile(store, memberId)?.body).toBe(profileBody);
    expect(getChatProfile(store, "chat-a")?.body).toBe(chatBody);
    expect(readDiaryDay(store, "chat-a", todayKey).map((n) => n.body)).toEqual([
      diaryBody,
    ]);
    // Transcript died with the Session.
    expect(hub.readTranscript("chat-a")).toEqual([]);

    // Next Session: fresh hub, same durable store — memory injects.
    const nextHub = new SessionHub();
    nextHub.getOrStart("chat-a");
    const instructions = buildTurnInstructions(
      store,
      {
        kind: "message",
        chatId: "chat-a",
        memberId,
        text: "ну что",
      },
      new Date(`${todayKey}T15:00:00+03:00`),
      { transcript: nextHub.readTranscript("chat-a") },
    );

    expect(instructions).toContain(profileBody);
    expect(instructions).toContain(chatBody);
    expect(instructions).toContain(diaryBody);
    expect(instructions).toContain(todayKey);
  });
});

describe("T69.4 — cross-chat Member Profile (ADR 0009)", () => {
  const { freshStore } = useMigratedStore("memory-cross");

  test("Member Profile from chat A injects in chat B; A Diary/Chat Profile do not", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, "chat-a");
    seedSameCalendarChat(store, "chat-b");
    const memberId = "m-cross";

    await writeMemberProfile(
      store,
      "chat-a",
      memberId,
      "Аня, на ты. Готовится к суду.",
    );
    await writeChatProfile(store, "chat-a", "В чате А шутят про баню");
    await appendDiaryNote(
      store,
      "chat-a",
      "2026-08-04",
      "в чате А говорили про ремонт",
    );
    await writeChatProfile(store, "chat-b", "В чате B коротко");

    const blocksB = buildTurnMemoryInjection({
      store,
      chatId: "chat-b",
      memberId,
      todayKey: "2026-08-05",
      kind: "message",
    });
    const joined = blocksB.join("\n\n");

    expect(joined).toContain("Аня, на ты. Готовится к суду.");
    expect(joined).toContain("В чате B коротко");
    expect(joined).not.toContain("В чате А шутят про баню");
    expect(joined).not.toContain("ремонт");
    expect(joined).not.toContain("Дневник");
  });
});

describe("T69.5 — restart: Profiles/Diary survive; Session transcript does not", () => {
  test("close+reopen Store keeps memory; new SessionHub has empty transcript", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sobri-memory-restart-"));
    const path = join(dir, "test.db");
    try {
      const store1 = await openStore(path);
      migrate(store1);
      seedSameCalendarChat(store1, "chat-r");
      const memberId = "m-restart";
      await writeMemberProfile(
        store1,
        "chat-r",
        memberId,
        "Кирилл, на ты",
      );
      await writeChatProfile(store1, "chat-r", "В чате спокойно");
      await appendDiaryNote(store1, "chat-r", "2026-08-04", "говорил про работу");

      const hub1 = new SessionHub();
      hub1.getOrStart("chat-r");
      hub1.appendTranscript("chat-r", {
        role: "member",
        memberId,
        text: "эфемерная реплика",
        at: Date.now(),
      });
      expect(hub1.readTranscript("chat-r")).toHaveLength(1);
      store1.close();

      // Process-restart stand-in: same DB file, fresh Store + SessionHub.
      const store2 = await openStore(path);
      expect(getMemberProfile(store2, memberId)?.body).toBe("Кирилл, на ты");
      expect(getChatProfile(store2, "chat-r")?.body).toBe("В чате спокойно");
      expect(
        readDiaryDay(store2, "chat-r", "2026-08-04").map((n) => n.body),
      ).toEqual(["говорил про работу"]);

      const hub2 = new SessionHub();
      expect(hub2.size).toBe(0);
      expect(hub2.readTranscript("chat-r")).toEqual([]);

      const instructions = buildTurnInstructions(
        store2,
        {
          kind: "message",
          chatId: "chat-r",
          memberId,
          text: "привет",
        },
        new Date("2026-08-05T12:00:00+03:00"),
      );
      expect(instructions).toContain("Кирилл, на ты");
      expect(instructions).toContain("говорил про работу");
      expect(instructions).not.toContain("эфемерная реплика");
      store2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
