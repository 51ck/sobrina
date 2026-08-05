/**
 * T69.3 — end-to-end memory path over a real store (fake model/writer).
 * See .scratch/memory/issues/11-unstub-integration.md.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  getChatProfile,
  getMemberProfile,
  readDiaryDay,
  resetChatMemoryLocksForTests,
} from "./memory.ts";
import {
  awaitPendingMemoryWriters,
  createMemoryWriterIdleClose,
  resetMemoryWriterStateForTests,
  type CreateMemoryWriter,
  type MemoryWriterEdits,
} from "./memorywriter.ts";
import { SessionHub } from "./session.ts";
import {
  buildTurnInstructions,
  createMessageTurnRunner,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import {
  seedSameCalendarChat,
  useMigratedStore,
} from "./test-helpers.ts";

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
