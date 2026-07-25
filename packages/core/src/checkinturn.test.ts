/**
 * Day resolution in dialogue (T54). See
 * .scratch/agent/issues/05-day-resolution-in-dialogue.md.
 *
 * Turn-level fixtures: a fake agent stands in for the model (no live
 * model in tests), but every tool it calls is the real core T24 tool
 * against a temp DB, and the tool trace is recorded by the wrapper
 * rather than written by the agent — so "asked instead of recording" and
 * "recorded exactly once" are observed facts, not test bookkeeping.
 */
import { describe, expect, test } from "bun:test";
import { getCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { closeDay, ensureOpenDay, type DayKey } from "./day.ts";
import { SessionHub } from "./session.ts";
import { runTurn, type SessionTurnAgent } from "./sessionturn.ts";
import { createSobriTools } from "./tools.ts";
import type { ChatDayResolution } from "./checkinday.ts";
import type { Store } from "./store.ts";
import {
  seedSameCalendarChat,
  toolCtx,
  traceToolCalls,
  useMigratedStore,
} from "./test-helpers.ts";

const CHAT = "chat-1";
const MEMBER = "member-1";

function seedChat(store: Store): DayKey {
  const { todayKey } = seedSameCalendarChat(store, CHAT);
  joinChecklist(store, CHAT, MEMBER);
  return todayKey;
}

/**
 * A fake agent that does what `DAY_RESOLUTION_POLICY` instructs: resolve
 * first, then either ask one question or call the verb `accepts` names.
 * Shared by the fixtures below so each one varies only the ledger state,
 * not the agent's discipline.
 */
function policyFollowingAgent(
  tools: ReturnType<typeof createSobriTools>,
  explicitDay?: DayKey,
): SessionTurnAgent {
  return {
    async generate() {
      const resolved = (await tools.resolveDay.execute!(
        { chatId: CHAT, memberId: MEMBER, explicitDay },
        toolCtx,
      )) as ChatDayResolution;

      if ("unclear" in resolved) {
        return { text: "За какой день отметить — за сегодня или за вчера?" };
      }
      if (resolved.accepts === "correct") {
        await tools.correctCheckIn.execute!(
          { chatId: CHAT, memberId: MEMBER, dayKey: resolved.dayKey, intent: "sober" },
          toolCtx,
        );
        return { text: "Поправил на трезвый." };
      }
      if (resolved.accepts === "none") {
        return { text: "Этот день уже не поправить." };
      }
      await tools.recordCheckIn.execute!(
        { chatId: CHAT, memberId: MEMBER, dayKey: resolved.dayKey, intent: "sober" },
        toolCtx,
      );
      return { text: "Записал трезвый день." };
    },
  };
}

describe("T54.4 — unclear resolution asks, and writes nothing", () => {
  const { freshStore } = useMigratedStore("checkinturn-unclear");

  test("a named Day that can't be fixed produces one question and no Check-in", async () => {
    const store = await freshStore();
    seedChat(store);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => policyFollowingAgent(tools, "2020-01-01") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я был трезвый 1 января 2020" },
    );

    expect(toolCalls).toEqual(["resolve-day"]);
    expect(result.text.match(/\?/g)).toHaveLength(1);
    expect(getCheckIn(store, CHAT, MEMBER, "2020-01-01")).toBeNull();
  });
});

describe("T54.4 — resolved Day records exactly once", () => {
  const { freshStore } = useMigratedStore("checkinturn-record");

  test("open Day: resolveDay then a single recordCheckIn", async () => {
    const store = await freshStore();
    const today = seedChat(store);
    ensureOpenDay(store, CHAT, today);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => policyFollowingAgent(tools) },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сегодня трезвый" },
    );

    expect(toolCalls).toEqual(["resolve-day", "record-check-in"]);
    expect(result.text).toBe("Записал трезвый день.");
    expect(getCheckIn(store, CHAT, MEMBER, today)?.status).toBe("sober");
  });

  test("closed Day inside the window: correctCheckIn, never recordCheckIn", async () => {
    const store = await freshStore();
    const today = seedChat(store);
    const seedTools = createSobriTools(store);
    await seedTools.recordCheckIn.execute!(
      { chatId: CHAT, memberId: MEMBER, dayKey: today, intent: "slip" },
      toolCtx,
    );
    closeDay(store, CHAT, today);

    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));
    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => policyFollowingAgent(tools, today) },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я всё-таки был трезвый" },
    );

    expect(toolCalls).toEqual(["resolve-day", "correct-check-in"]);
    expect(result.text).toBe("Поправил на трезвый.");
    expect(getCheckIn(store, CHAT, MEMBER, today)?.status).toBe("sober");
  });
});
