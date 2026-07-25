import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestContext } from "@mastra/core/request-context";
import { migrate } from "./migrate.ts";
import { openStore, type Store } from "./store.ts";
import { getCheckIn } from "./checkin.ts";
import { createSobriTools } from "./tools.ts";
import { SessionHub } from "./session.ts";
import {
  createProductionAgentFactory,
  runTurn,
  type SessionTurnAgent,
  type SessionTurnEvent,
} from "./sessionturn.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-sessionturn-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

const toolCtx = { requestContext: new RequestContext() };

describe("T52.2/T52.3 — runTurn mutex", () => {
  test("overlapping turns for the same chat serialize", async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const hub = new SessionHub();
    const createAgent = (event: SessionTurnEvent): SessionTurnAgent => ({
      async generate(text) {
        if (text === "first") {
          order.push("start-1");
          await gate;
          order.push("end-1");
        } else {
          order.push("start-2");
          order.push("end-2");
        }
        return { text: `${event.chatId}:${text}` };
      },
    });

    const p1 = runTurn(
      { hub, createAgent },
      { kind: "message", chatId: "chat-1", text: "first" },
    );
    const p2 = runTurn(
      { hub, createAgent },
      { kind: "message", chatId: "chat-1", text: "second" },
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(["start-1"]);

    releaseFirst();
    await Promise.all([p1, p2]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  test("different chats run independently, not queued behind each other", async () => {
    const hub = new SessionHub();
    const createAgent = (): SessionTurnAgent => ({
      async generate(text) {
        return { text };
      },
    });

    const [a, b] = await Promise.all([
      runTurn({ hub, createAgent }, { kind: "message", chatId: "chat-a", text: "hi" }),
      runTurn({ hub, createAgent }, { kind: "message", chatId: "chat-b", text: "hi" }),
    ]);
    expect(a.text).toBe("hi");
    expect(b.text).toBe("hi");
  });

  test("T52.4 — askWithOptions on the agent's result round-trips through runTurn", async () => {
    const hub = new SessionHub();
    const createAgent = (): SessionTurnAgent => ({
      async generate(text) {
        return {
          text,
          askWithOptions: { kind: "option", optionId: "sober" },
        };
      },
    });

    const result = await runTurn(
      { hub, createAgent },
      { kind: "message", chatId: "chat-1", text: "hi" },
    );
    expect(result.askWithOptions).toEqual({ kind: "option", optionId: "sober" });
  });
});

describe("T52.1/T52.5 — tool-forced path records a Check-in via core T24 tools", () => {
  const { freshStore } = useMigratedStore();

  test("agent's generate() calls a real core tool -> row lands in temp DB", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const hub = new SessionHub();

    // No live model: this "agent" simulates the model having decided
    // to call recordCheckIn, exactly the tool-forced smoke path T52.5
    // allows in place of a mocked LanguageModel.
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        await tools.recordCheckIn.execute!(
          {
            chatId: "chat-1",
            memberId: "member-1",
            dayKey: "2024-01-01",
            intent: "sober",
          },
          toolCtx,
        );
        return { text: "done" };
      },
    });

    const result = await runTurn(
      { hub, createAgent },
      { kind: "message", chatId: "chat-1", memberId: "member-1", text: "трезвый" },
    );

    expect(result.text).toBe("done");
    const checkIn = getCheckIn(store, "chat-1", "member-1", "2024-01-01");
    expect(checkIn?.status).toBe("sober");
  });
});

describe("T52.1/T52.4 — createProductionAgentFactory", () => {
  const { freshStore } = useMigratedStore();

  test("wires chat instructions + tools without touching the network", async () => {
    const store = await freshStore();
    const createAgent = createProductionAgentFactory({
      store,
      model: "test-provider/test-model",
    });
    const agent = createAgent({ kind: "message", chatId: "chat-1", text: "hi" });
    // Construction-only assertion — never calls generate() (no live model in tests).
    expect(typeof agent.generate).toBe("function");
  });
});
