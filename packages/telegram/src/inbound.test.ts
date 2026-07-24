import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openStore, SessionHub, type Store } from "@sobri/core";
import { handleInboundEvent, type NormalizedInboundEvent } from "./inbound.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-inbound-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

function messageEvent(
  chatId: number,
  text: string,
  chatType = "group",
): NormalizedInboundEvent {
  return {
    kind: "message",
    chat: { id: chatId, type: chatType },
    userId: 1,
    text,
  };
}

function callbackEvent(chatId: number, data: string): NormalizedInboundEvent {
  return {
    kind: "callback_query",
    chat: { id: chatId, type: "supergroup" },
    userId: 1,
    text: data,
  };
}

describe("T32.1/T32.2 — message and callback_query enter the Session path", () => {
  const { freshStore } = useMigratedStore();

  test("group message creates the core chat and opens a Session", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent(
      { store, sessionHub },
      messageEvent(-100111, "hi"),
    );

    expect(sessionHub.size).toBe(1);
    const rows = store.db
      .query("SELECT id FROM chats WHERE id = ?")
      .get("tg:chat:-100111");
    expect(rows).not.toBeNull();
  });

  test("callback_query takes the same Session path as message", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent(
      { store, sessionHub },
      callbackEvent(-100222, "checkin:sober"),
    );

    expect(sessionHub.size).toBe(1);
    const rows = store.db
      .query("SELECT id FROM chats WHERE id = ?")
      .get("tg:chat:-100222");
    expect(rows).not.toBeNull();
  });

  test("T34.3 — decoded askWithOptions payload reaches the turn body untouched", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    const seen: NormalizedInboundEvent[] = [];
    const event: NormalizedInboundEvent = {
      ...callbackEvent(-100777, "askopt:sober"),
      askWithOptions: { kind: "option", optionId: "sober" },
    };

    await handleInboundEvent(
      { store, sessionHub, onTurn: (e) => void seen.push(e) },
      event,
    );

    expect(seen[0]?.askWithOptions).toEqual({
      kind: "option",
      optionId: "sober",
    });
  });

  test("second event for the same chat reuses the same Session", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent({ store, sessionHub }, messageEvent(-100333, "a"));
    const first = sessionHub.getOrStart("tg:chat:-100333");
    await handleInboundEvent({ store, sessionHub }, messageEvent(-100333, "b"));
    const second = sessionHub.getOrStart("tg:chat:-100333");

    expect(second.startedAt).toBe(first.startedAt);
    expect(sessionHub.size).toBe(1);
  });
});

describe("T32.3 — non-group chats dropped", () => {
  const { freshStore } = useMigratedStore();

  test("private chat message is dropped: no core chat, no Session", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent(
      { store, sessionHub },
      messageEvent(555, "dm text", "private"),
    );

    expect(sessionHub.size).toBe(0);
    const rows = store.db.query("SELECT COUNT(*) AS n FROM chats").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });

  test("missing chat on the event is dropped without throwing", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await expect(
      handleInboundEvent(
        { store, sessionHub },
        { kind: "message", chat: undefined, userId: 1, text: "x" },
      ),
    ).resolves.toBeUndefined();
    expect(sessionHub.size).toBe(0);
  });
});

describe("T32.4 — two chats independent, same chat serializes", () => {
  const { freshStore } = useMigratedStore();

  test("two different chats get independent Sessions", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent({ store, sessionHub }, messageEvent(-1, "a"));
    await handleInboundEvent({ store, sessionHub }, messageEvent(-2, "b"));

    expect(sessionHub.size).toBe(2);
  });

  test("turns for the same chat run one at a time (mutex), not interleaved", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const deps = {
      store,
      sessionHub,
      onTurn: async (event: NormalizedInboundEvent) => {
        if (event.text === "first") {
          order.push("start-1");
          await gate;
          order.push("end-1");
        } else {
          order.push("start-2");
          order.push("end-2");
        }
      },
    };

    const p1 = handleInboundEvent(deps, messageEvent(-100999, "first"));
    const p2 = handleInboundEvent(deps, messageEvent(-100999, "second"));

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(["start-1"]);

    releaseFirst();
    await Promise.all([p1, p2]);

    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  test("two chats' turns run concurrently, not queued behind each other", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    const order: string[] = [];
    let releaseChatA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseChatA = resolve;
    });

    const deps = {
      store,
      sessionHub,
      onTurn: async (event: NormalizedInboundEvent) => {
        if (event.chat?.id === -1) {
          order.push("start-A");
          await gateA;
          order.push("end-A");
        } else {
          order.push("start-B");
          order.push("end-B");
        }
      },
    };

    const pA = handleInboundEvent(deps, messageEvent(-1, "x"));
    const pB = handleInboundEvent(deps, messageEvent(-2, "y"));

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(["start-A", "start-B", "end-B"]);

    releaseChatA();
    await Promise.all([pA, pB]);
    expect(order).toEqual(["start-A", "start-B", "end-B", "end-A"]);
  });
});
