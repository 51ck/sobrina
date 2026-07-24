import { describe, expect, test } from "bun:test";
import { createCoalescer, SessionHub } from "./session.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("T20.2 — getOrStart (single Session per chat)", () => {
  test("repeated calls for the same chat return the same Session", () => {
    const hub = new SessionHub();
    const first = hub.getOrStart("chat-1");
    const second = hub.getOrStart("chat-1");
    expect(second.chatId).toBe(first.chatId);
    expect(second.startedAt).toBe(first.startedAt);
    expect(hub.size).toBe(1);
  });

  test("different chats get independent Sessions", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-1");
    hub.getOrStart("chat-2");
    expect(hub.size).toBe(2);
  });
});

describe("T20.3 — runTurn (per-chat mutex)", () => {
  test("overlapping turns for the same chat cannot interleave", async () => {
    const hub = new SessionHub();
    const order: string[] = [];

    const turnA = hub.runTurn("chat-1", async () => {
      order.push("A start");
      await sleep(20);
      order.push("A end");
    });
    const turnB = hub.runTurn("chat-1", async () => {
      order.push("B start");
      await sleep(1);
      order.push("B end");
    });

    await Promise.all([turnA, turnB]);
    expect(order).toEqual(["A start", "A end", "B start", "B end"]);
  });

  test("two different chats do not serialize against each other", async () => {
    const hub = new SessionHub();
    const order: string[] = [];

    const chat1 = hub.runTurn("chat-1", async () => {
      await sleep(20);
      order.push("chat-1 done");
    });
    const chat2 = hub.runTurn("chat-2", async () => {
      order.push("chat-2 done");
    });

    await Promise.all([chat1, chat2]);
    // chat-2's turn has no sleep, so it settles first despite starting second.
    expect(order).toEqual(["chat-2 done", "chat-1 done"]);
  });

  test("a rejected turn does not block the next queued turn", async () => {
    const hub = new SessionHub();

    const failing = hub.runTurn("chat-1", () => {
      throw new Error("boom");
    });
    await expect(failing).rejects.toThrow("boom");

    const following = await hub.runTurn("chat-1", () => "still runs");
    expect(following).toBe("still runs");
  });
});

describe("T20.4 — idle close + activity reset", () => {
  test("idle fires after the configured timeout: closes Session, runs the memory-refactor hook", async () => {
    const closed: string[] = [];
    const hub = new SessionHub({
      idleTimeoutMs: 20,
      onIdleClose: (chatId) => {
        closed.push(chatId);
      },
    });

    hub.getOrStart("chat-1");
    expect(hub.size).toBe(1);

    await sleep(50);
    expect(hub.size).toBe(0);
    expect(closed).toEqual(["chat-1"]);
  });

  test("activity resets the idle timer — Session survives past the original window", async () => {
    const hub = new SessionHub({ idleTimeoutMs: 30 });

    hub.getOrStart("chat-1");
    await sleep(20);
    hub.getOrStart("chat-1"); // activity before the original 30ms window elapses
    await sleep(20); // now 40ms since start, but only 20ms since the reset

    expect(hub.size).toBe(1);

    await sleep(30); // let it actually go idle now
    expect(hub.size).toBe(0);
  });

  test("runTurn also counts as activity", async () => {
    const hub = new SessionHub({ idleTimeoutMs: 30 });

    hub.getOrStart("chat-1");
    await sleep(20);
    await hub.runTurn("chat-1", () => "ok");
    await sleep(20);

    expect(hub.size).toBe(1);
  });
});

describe("T20.6 — restart has no durable Session row required", () => {
  test("a fresh SessionHub instance needs no prior state to start a Session for any chatId", () => {
    const first = new SessionHub();
    first.getOrStart("chat-1");

    // Simulates a process restart: a brand-new hub, no shared storage.
    const second = new SessionHub();
    expect(second.size).toBe(0);
    const session = second.getOrStart("chat-1");
    expect(session.chatId).toBe("chat-1");
  });
});

describe("T20.5 — createCoalescer (optional burst-event helper, not wired into runTurn)", () => {
  test("only the last call within the window actually runs", async () => {
    const calls: number[] = [];
    const coalesce = createCoalescer(20);

    coalesce("key-1", () => calls.push(1));
    coalesce("key-1", () => calls.push(2));
    coalesce("key-1", () => calls.push(3));

    await sleep(60);
    expect(calls).toEqual([3]);
  });

  test("different keys do not cancel each other", async () => {
    const calls: string[] = [];
    const coalesce = createCoalescer(20);

    coalesce("a", () => calls.push("a"));
    coalesce("b", () => calls.push("b"));

    await sleep(60);
    expect(calls.sort()).toEqual(["a", "b"]);
  });
});
