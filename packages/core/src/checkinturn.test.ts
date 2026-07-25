/**
 * Day resolution in dialogue (T54) + conversational Check-in (T55). See
 * .scratch/agent/issues/05-day-resolution-in-dialogue.md,
 * .scratch/agent/issues/06-conversational-check-in.md.
 *
 * Turn-level fixtures: a fake agent stands in for the model (no live
 * model in tests), but every tool it calls is the real core T24 tool
 * against a temp DB, and the tool trace is recorded by the wrapper
 * rather than written by the agent — so "asked instead of recording" and
 * "recorded exactly once" are observed facts, not test bookkeeping.
 */
import { describe, expect, test } from "bun:test";
import { getCheckIn } from "./checkin.ts";
import { isOnChecklist, joinChecklist } from "./checklist.ts";
import { grantGraceToken, hasGraceToken } from "./grace.ts";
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

type CorrectCheckInResult = {
  readonly checkIn: { readonly status: string };
  readonly graceTokenRefunded: boolean;
};

/**
 * One fake agent doing exactly what the policy blocks instruct: resolve
 * the Day first (T54), then ask one question, or call the verb `accepts`
 * names with the speech's intent (T55), then narrate from the tool result
 * — including the refund sentence, which comes from `graceTokenRefunded`
 * rather than the agent's guess. Every fixture below shares it, so each
 * one varies only the ledger state and the intent, never the agent's
 * discipline.
 */
function checkInAgent(
  tools: ReturnType<typeof createSobriTools>,
  intent: "sober" | "slip",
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
      if (resolved.accepts === "none") {
        return { text: "За этот день уже ничего не поправить." };
      }
      if (resolved.accepts === "correct") {
        const fixed = (await tools.correctCheckIn.execute!(
          { chatId: CHAT, memberId: MEMBER, dayKey: resolved.dayKey, intent },
          toolCtx,
        )) as CorrectCheckInResult;
        const refund = fixed.graceTokenRefunded ? ", заморозка вернулась" : "";
        return { text: `Поправил: ${fixed.checkIn.status}${refund}.` };
      }

      const written = (await tools.recordCheckIn.execute!(
        { chatId: CHAT, memberId: MEMBER, dayKey: resolved.dayKey, intent },
        toolCtx,
      )) as { status: string };
      return { text: `Записал: ${written.status}.` };
    },
  };
}

describe("T55.4 — slip, then a late sober fix, in that tool order", () => {
  const { freshStore } = useMigratedStore("checkinturn-latefix");

  test("slip spends the token, the late fix returns it, narration follows the tool", async () => {
    const store = await freshStore();
    const today = seedChat(store);
    grantGraceToken(store, CHAT, MEMBER);
    ensureOpenDay(store, CHAT, today);

    // Turn 1 — «сорвался» while the Day is open: recordCheckIn, and the
    // held token shields the slip (minor_slip, token spent).
    const first = traceToolCalls(createSobriTools(store));
    const slipTurn = await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(first.tools, "slip") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сорвался" },
    );

    expect(first.toolCalls).toEqual(["resolve-day", "record-check-in"]);
    expect(slipTurn.text).toBe("Записал: minor_slip.");
    expect(getCheckIn(store, CHAT, MEMBER, today)?.spentGraceToken).toBe(true);
    expect(hasGraceToken(store, CHAT, MEMBER)).toBe(false);

    // Deadline closes the Day; the late-fix window is still open.
    closeDay(store, CHAT, today);

    // Turn 2 — «всё-таки был трезвый»: correctCheckIn only, and the
    // refund sentence comes from the tool's graceTokenRefunded flag.
    const second = traceToolCalls(createSobriTools(store));
    const fixTurn = await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(second.tools, "sober") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я всё-таки был трезвый" },
    );

    expect(second.toolCalls).toEqual(["resolve-day", "correct-check-in"]);
    expect(fixTurn.text).toBe("Поправил: sober, заморозка вернулась.");
    expect(getCheckIn(store, CHAT, MEMBER, today)?.status).toBe("sober");
    expect(hasGraceToken(store, CHAT, MEMBER)).toBe(true);
  });

  test("a fix with no token spent does not claim a refund", async () => {
    const store = await freshStore();
    const today = seedChat(store);
    ensureOpenDay(store, CHAT, today);

    const first = traceToolCalls(createSobriTools(store));
    await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(first.tools, "slip") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сорвался" },
    );
    expect(first.toolCalls).toEqual(["resolve-day", "record-check-in"]);
    // No token held, so the slip is unshielded and nothing was spent.
    expect(getCheckIn(store, CHAT, MEMBER, today)?.status).toBe("major_slip");
    closeDay(store, CHAT, today);

    const second = traceToolCalls(createSobriTools(store));
    const fixTurn = await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(second.tools, "sober") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я всё-таки был трезвый" },
    );

    expect(second.toolCalls).toEqual(["resolve-day", "correct-check-in"]);
    expect(fixTurn.text).toBe("Поправил: sober.");
    expect(hasGraceToken(store, CHAT, MEMBER)).toBe(false);
  });
});

describe("T55.2 — a Check-in from someone not on the Checklist joins them", () => {
  const { freshStore } = useMigratedStore("checkinturn-join");

  test("recordCheckIn alone puts the member on the Checklist", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    ensureOpenDay(store, CHAT, todayKey);
    expect(isOnChecklist(store, CHAT, MEMBER)).toBe(false);

    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));
    await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(tools, "sober") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сегодня трезвый" },
    );

    // No join-checklist call: the record verb composes the join itself.
    expect(toolCalls).toEqual(["resolve-day", "record-check-in"]);
    expect(isOnChecklist(store, CHAT, MEMBER)).toBe(true);
    expect(getCheckIn(store, CHAT, MEMBER, todayKey)?.status).toBe("sober");
  });
});

describe("T54.4 — unclear resolution asks, and writes nothing", () => {
  const { freshStore } = useMigratedStore("checkinturn-unclear");

  test("a named Day that can't be fixed produces one question and no Check-in", async () => {
    const store = await freshStore();
    seedChat(store);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => checkInAgent(tools, "sober", "2020-01-01") },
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
      { hub: new SessionHub(), createAgent: () => checkInAgent(tools, "sober") },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сегодня трезвый" },
    );

    expect(toolCalls).toEqual(["resolve-day", "record-check-in"]);
    expect(result.text).toBe("Записал: sober.");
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
      { hub: new SessionHub(), createAgent: () => checkInAgent(tools, "sober", today) },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я всё-таки был трезвый" },
    );

    expect(toolCalls).toEqual(["resolve-day", "correct-check-in"]);
    expect(result.text).toBe("Поправил: sober.");
    expect(getCheckIn(store, CHAT, MEMBER, today)?.status).toBe("sober");
  });
});
