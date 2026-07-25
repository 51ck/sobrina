import { describe, expect, test } from "bun:test";
import { setCharacter } from "./character.ts";
import { grantGraceToken } from "./grace.ts";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import { SessionHub } from "./session.ts";
import { createSobriTools, type SobriTools } from "./tools.ts";
import {
  buildTurnInstructions,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { buildTurnContext, TOOL_AUTHORITY_POLICY } from "./turnpolicy.ts";
import {
  claimsLedgerFactWithoutToolResult,
  statesLedgerFact,
  toolCtx,
  traceToolCalls,
  useMigratedStore,
} from "./test-helpers.ts";

/** Ids read from the tools themselves, so a tool rename can't silently blind the fixture. */
function ledgerToolIds(tools: SobriTools): readonly string[] {
  return [
    tools.fullStats.id,
    tools.recordCheckIn.id,
    tools.correctCheckIn.id,
    tools.daySummaryFacts.id,
    tools.resolveDay.id,
  ];
}

describe("T53.1/T53.2 — tool authority policy text", () => {
  test("states that tool results beat narrative and that numbers come from tools", () => {
    expect(TOOL_AUTHORITY_POLICY).toContain("прав инструмент");
    expect(TOOL_AUTHORITY_POLICY).toContain(
      "Сначала вызов инструмента, потом слова",
    );
    expect(TOOL_AUTHORITY_POLICY).toContain("Числа берёшь только из результата");
  });

  test("names the ledger-owned facts the agent may not assert unbacked", () => {
    for (const fact of ["Чек-ин", "стрик", "Антистрик", "заморозку"]) {
      expect(TOOL_AUTHORITY_POLICY).toContain(fact);
    }
  });

  test("forbids bypassing Grace Token / status rules", () => {
    expect(TOOL_AUTHORITY_POLICY).toContain("Grace Token");
    expect(TOOL_AUTHORITY_POLICY).toContain("Не обходишь их");
  });

  test("T53.3 — unavailable tool means saying so, not guessing a number", () => {
    expect(TOOL_AUTHORITY_POLICY).toContain("не называй никаких чисел");
  });
});

describe("T53.1 — turn context block", () => {
  test("carries the ids tools need, marked as non-speech", () => {
    const block = buildTurnContext({ chatId: "chat-1", memberId: "member-1" });
    expect(block).toContain("chatId: chat-1");
    expect(block).toContain("memberId автора реплики: member-1");
    expect(block).toContain("никаких id в речи");
  });

  test("unknown author asks who is meant instead of inventing a memberId", () => {
    const block = buildTurnContext({ chatId: "chat-1" });
    expect(block).toContain("Автор реплики неизвестен");
    expect(block).not.toContain("memberId автора");
  });
});

describe("T53.1 — buildTurnInstructions composition", () => {
  const { freshStore } = useMigratedStore("turnpolicy");

  test("Character block first, then policy, then turn context", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "apollo");

    const instructions = buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-1",
      memberId: "member-1",
      text: "какой у меня streak?",
    });

    const characterAt = instructions.indexOf(SOBRI_PEER_FOUNDATION);
    const policyAt = instructions.indexOf(TOOL_AUTHORITY_POLICY);
    const contextAt = instructions.indexOf("chatId: chat-1");
    expect(characterAt).toBeGreaterThanOrEqual(0);
    expect(policyAt).toBeGreaterThan(characterAt);
    expect(contextAt).toBeGreaterThan(policyAt);
    // The face still speaks — policy is layered on, not instead of it.
    expect(instructions).toContain("Аполлон");
  });

  test("policy is present even before an admin picked a Character", async () => {
    const store = await freshStore();
    const instructions = buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-1",
      text: "какой у меня streak?",
    });
    expect(instructions).toContain(TOOL_AUTHORITY_POLICY);
  });
});

describe("T53.3 — statesLedgerFact only fires on ledger-owned claims", () => {
  test("numbers next to ledger words, and bare заморозка есть/нет, count", () => {
    expect(statesLedgerFact("Стрик: 3.")).toBe(true);
    expect(statesLedgerFact("Заморозка есть.")).toBe(true);
    expect(statesLedgerFact("Трезвых дней 12 из 14.")).toBe(true);
  });

  test("times and dates on their own do not count", () => {
    expect(statesLedgerFact("Напомню в 21:00.")).toBe(false);
    expect(statesLedgerFact("Сейчас не могу посмотреть — попробуем позже.")).toBe(
      false,
    );
  });
});

describe("T53.3 — turn trace fixture: no ledger claim without a tool result", () => {
  const { freshStore } = useMigratedStore("turnpolicy-trace");

  /**
   * Three sober Days + an explicitly granted Grace Token. The token is
   * granted directly rather than left to `recordCheckIn`'s earn path so
   * this fixture asserts a stable `hasGraceToken: true` either side of
   * that path's own behavior — see `.scratch/core/issues/17-grace-token-
   * earn-never-fires.md`.
   */
  async function seedSoberDays(store: Awaited<ReturnType<typeof freshStore>>) {
    const tools = createSobriTools(store);
    for (const dayKey of ["2024-01-01", "2024-01-02", "2024-01-03"]) {
      await tools.recordCheckIn.execute!(
        { chatId: "chat-1", memberId: "member-1", dayKey, intent: "sober" },
        toolCtx,
      );
    }
    grantGraceToken(store, "chat-1", "member-1");
  }

  const streakQuestion = {
    kind: "message",
    chatId: "chat-1",
    memberId: "member-1",
    text: "какой у меня streak?",
  } as const;

  test("compliant turn reads fullStats and quotes only its fields", async () => {
    const store = await freshStore();
    await seedSoberDays(store);

    // The trace is recorded by the tool wrapper, not by the fake agent —
    // so it reflects tool calls that actually returned a result.
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        const stats = await tools.fullStats.execute!(
          { chatId: "chat-1", memberId: "member-1" },
          toolCtx,
        );
        return {
          text: `Стрик: ${stats.streak}. Заморозка ${stats.hasGraceToken ? "есть" : "нет"}.`,
        };
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      streakQuestion,
    );

    expect(toolCalls).toEqual(["full-stats"]);
    expect(result.text).toBe("Стрик: 3. Заморозка есть.");
    expect(
      claimsLedgerFactWithoutToolResult(
        { toolCalls, text: result.text },
        ledgerToolIds(tools),
      ),
    ).toBe(false);
  });

  test("fixture flags a turn that states a streak with no ledger tool call", async () => {
    const store = await freshStore();
    await seedSoberDays(store);

    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        return { text: "Стрик у тебя 7, красавчик!" };
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      streakQuestion,
    );

    expect(toolCalls).toEqual([]);
    expect(
      claimsLedgerFactWithoutToolResult(
        { toolCalls, text: result.text },
        ledgerToolIds(tools),
      ),
    ).toBe(true);
  });

  test("tool unavailable — turn refuses the number instead of guessing", async () => {
    const store = await freshStore();
    await seedSoberDays(store);

    const real = createSobriTools(store);
    // fullStats throws the way an unreachable/failing verb would; every
    // other tool stays real, so nothing else about the turn is faked.
    const broken: SobriTools = {
      ...real,
      fullStats: new Proxy(real.fullStats, {
        get(target, prop, receiver) {
          if (prop !== "execute") return Reflect.get(target, prop, receiver);
          return () => Promise.reject(new Error("full-stats unavailable"));
        },
      }),
    };
    const { tools, toolCalls } = traceToolCalls(broken);

    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        try {
          const stats = await tools.fullStats.execute!(
            { chatId: "chat-1", memberId: "member-1" },
            toolCtx,
          );
          return { text: `Стрик: ${stats.streak}.` };
        } catch {
          return { text: "Сейчас не могу посмотреть статистику — загляну позже." };
        }
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      streakQuestion,
    );

    // A throwing tool leaves no result in the trace...
    expect(toolCalls).toEqual([]);
    // ...and the reply claims nothing the ledger owns, so no violation.
    expect(
      claimsLedgerFactWithoutToolResult(
        { toolCalls, text: result.text },
        ledgerToolIds(tools),
      ),
    ).toBe(false);
  });
});
