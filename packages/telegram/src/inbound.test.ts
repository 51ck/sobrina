import { describe, expect, test } from "bun:test";
import {
  SessionHub,
  createMessageTurnRunner,
  getMemberIdentity,
  setMemberAddressForm,
  type SessionTurnAgent,
  type TurnResult,
} from "@sobri/core";
import { handleInboundEvent, type NormalizedInboundEvent } from "./inbound.ts";
import { useMigratedStore } from "./test-helpers.ts";

function messageEvent(
  chatId: number,
  text: string,
  chatType = "group",
  extras: Partial<NormalizedInboundEvent> = {},
): NormalizedInboundEvent {
  return {
    kind: "message",
    chat: { id: chatId, type: chatType },
    userId: 1,
    text,
    ...extras,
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
  const { freshStore } = useMigratedStore("inbound");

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
  const { freshStore } = useMigratedStore("inbound");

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
  const { freshStore } = useMigratedStore("inbound");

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

/**
 * T72 — a turn hook that runs a core Session turn must complete, not
 * deadlock. See .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
 *
 * Why this can deadlock: `handleInboundEvent` runs `onTurn` *inside*
 * `sessionHub.runTurn(coreChatId, ...)` (inbound.ts:88), and
 * `SessionHub.runTurn` (core session.ts:83-95) chains on `entry.queue`
 * and immediately sets `entry.queue` to its own completion promise. So a
 * **nested** `sessionHub.runTurn` for the same chat waits on a promise
 * that only settles once the outer call returns — while the outer call is
 * awaiting the inner one. Permanent hang, one per chat, on the first
 * message. That is exactly why core split the turn body in T72:
 * `createMessageTurnRunner` calls `runTurnHeld` (no lock), never
 * `runTurn` (locks). Do not "simplify" it back.
 *
 * The hook drives the **real** `createMessageTurnRunner`, not a
 * hand-rolled call to `runTurnHeld`: the point is to guard the production
 * wiring, so that swapping the runner's internals back to the locking
 * `runTurn` fails here. Its `createAgent` seam (T52.5's pattern) stands in
 * for the live model.
 */
describe("T72 — Session turn inside the inbound turn hook does not deadlock", () => {
  const { freshStore } = useMigratedStore("inbound-t72");

  /**
   * A bare `await` on a deadlocked turn would hang CI forever instead of
   * failing it; racing a rejecting timer turns the regression into a red
   * test. That distinction is the whole point of this suite.
   */
  function withDeadline<T>(work: Promise<T>, ms = 1000): Promise<T> {
    let timer!: ReturnType<typeof setTimeout>;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`turn did not settle within ${ms}ms (deadlock)`)),
        ms,
      );
    });
    return Promise.race([work, expired]).finally(() => clearTimeout(timer));
  }

  /** No live model: the fake stands in for `createProductionAgentFactory`'s agent. */
  const fakeAgent = (text: string) => (): SessionTurnAgent => ({
    async generate() {
      return { text };
    },
  });

  test("turn hook running a core turn resolves instead of hanging", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    const results: TurnResult[] = [];

    await withDeadline(
      handleInboundEvent(
        {
          store,
          sessionHub,
          onTurn: async (event) => {
            const runSessionTurn = createMessageTurnRunner({
              store,
              model: "test/fake",
              createAgent: fakeAgent("ok"),
            });
            results.push(
              await runSessionTurn({
                chatId: "tg:chat:-100721",
                text: event.text ?? "",
              }),
            );
          },
        },
        messageEvent(-100721, "привет"),
      ),
    );

    expect(results).toEqual([{ text: "ok" }]);
  });

  test("two back-to-back messages for one chat both complete, in order", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    const order: string[] = [];

    const deps = {
      store,
      sessionHub,
      onTurn: async (event: NormalizedInboundEvent) => {
        const runSessionTurn = createMessageTurnRunner({
          store,
          model: "test/fake",
          createAgent: fakeAgent(event.text ?? ""),
        });
        const result = await runSessionTurn({
          chatId: "tg:chat:-100722",
          text: event.text ?? "",
        });
        order.push(result.text);
      },
    };

    await withDeadline(
      Promise.all([
        handleInboundEvent(deps, messageEvent(-100722, "first")),
        handleInboundEvent(deps, messageEvent(-100722, "second")),
      ]),
    );

    expect(order).toEqual(["first", "second"]);
  });
});

describe("T74.1 — inbound captures Telegram display name", () => {
  const { freshStore } = useMigratedStore("inbound-identity");

  test("a name arrives from a plain message", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent(
      { store, sessionHub },
      messageEvent(-100741, "привет", "group", {
        userId: 42,
        firstName: "Сергей",
        username: "sergey",
      }),
    );

    const identity = getMemberIdentity(store, "tg:user:42");
    expect(identity?.displayName).toBe("Сергей");
    expect(identity?.username).toBe("sergey");
    expect(identity?.name).toBe("Сергей");
    expect(identity?.gender).toBe("unknown");
  });

  test("Telegram name refresh never overwrites a self-stated address form", async () => {
    const store = await freshStore();
    const sessionHub = new SessionHub();
    await handleInboundEvent(
      { store, sessionHub },
      messageEvent(-100742, "hi", "group", {
        userId: 7,
        firstName: "Сергей",
      }),
    );
    await setMemberAddressForm(store, "tg:chat:-100742", "tg:user:7", "Серёга");
    await handleInboundEvent(
      { store, sessionHub },
      messageEvent(-100742, "again", "group", {
        userId: 7,
        firstName: "Sergey",
        username: "new_handle",
      }),
    );

    const identity = getMemberIdentity(store, "tg:user:7");
    expect(identity?.displayName).toBe("Sergey");
    expect(identity?.username).toBe("new_handle");
    expect(identity?.addressForm).toBe("Серёга");
    expect(identity?.name).toBe("Серёга");
  });
});
