/**
 * Integration smoke (T60). See
 * .scratch/agent/issues/11-integration-smoke.md, spec/roadmap.md
 * Phase 1, tech/architecture.md.
 *
 * Every turn kind already has its own unit-level fixture (T54–T58's
 * `checkinturn.test.ts`, `reminderturn.test.ts`, `summaryturn.test.ts`,
 * `progressturn.test.ts`); this file's job is different — prove the
 * slices hold together **in sequence**, one Session, one chat, one
 * shared tool trace, the way a real conversation actually runs: a
 * member checks in by text, the scheduler later wakes a Reminder, the
 * Day closes and gets a Summary, and a progress question afterward
 * reads back the same ledger. Every write is real (temp SQLite via
 * core T24 tools); only the model is faked, same convention as every
 * other turn-level fixture in this package.
 */
import { describe, expect, test } from "bun:test";
import { getCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import type { DaySummaryFacts } from "./daysummary.ts";
import type { ChatDayResolution } from "./checkinday.ts";
import { SessionHub } from "./session.ts";
import {
  buildReminderTurnInput,
  buildSummaryTurnInput,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { createSobriTools } from "./tools.ts";
import type { FullStats } from "./streak.ts";
import {
  seedSameCalendarChat,
  toolCtx,
  traceToolCalls,
  useMigratedStore,
} from "./test-helpers.ts";

const CHAT = "chat-1";
const MEMBER = "member-1";

const ANTISTREAK_LANGUAGE = ["антистрик", "подряд", "рейтинг", "хуже всех"];
function readsAsScoreboard(text: string): boolean {
  const lower = text.toLowerCase();
  return ANTISTREAK_LANGUAGE.some((phrase) => lower.includes(phrase));
}

describe("T60 — integration smoke: Check-in, Reminder, Summary, progress in one Session", () => {
  const { freshStore } = useMigratedStore("integrationsmoke");

  test("a full conversational + scheduler cycle over one shared tool trace", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    joinChecklist(store, CHAT, MEMBER);
    ensureOpenDay(store, CHAT, todayKey);

    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));
    const hub = new SessionHub();

    // T60.1 — text Check-in: resolveDay -> recordCheckIn -> Russian ack.
    const checkInAgent: SessionTurnAgent = {
      async generate() {
        const resolved = (await tools.resolveDay.execute!(
          { chatId: CHAT, memberId: MEMBER },
          toolCtx,
        )) as ChatDayResolution;
        if (resolved.unclear) return { text: "За какой день отмечаемся?" };

        await tools.recordCheckIn.execute!(
          {
            chatId: CHAT,
            memberId: MEMBER,
            dayKey: resolved.dayKey,
            intent: "sober",
          },
          toolCtx,
        );
        return { text: "Красавчик, записал — трезвый день." };
      },
    };

    const checkInResult = await runTurn(
      { hub, createAgent: () => checkInAgent },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "я сегодня трезвый" },
    );

    expect(checkInResult.text).toContain("трезвый");
    expect(getCheckIn(store, CHAT, MEMBER, todayKey)?.status).toBe("sober");
    expect(toolCalls).toEqual(["resolve-day", "record-check-in"]);

    // T60.2a — Reminder turn: no Check-in dialogue, defaults attached by
    // runTurn (T56.2) regardless of what the fake agent returns.
    const reminderAgent: SessionTurnAgent = {
      async generate() {
        return { text: "Как прошёл день? Отметьтесь ниже." };
      },
    };

    const reminderResult = await runTurn(
      { hub, createAgent: () => reminderAgent },
      {
        kind: "reminder",
        chatId: CHAT,
        text: buildReminderTurnInput(todayKey),
      },
    );

    expect(reminderResult.askWithOptions?.options.map((o) => o.id)).toEqual([
      "sober",
      "slip",
    ]);
    // The Reminder must never touch the ledger — it only speaks.
    expect(toolCalls).toEqual(["resolve-day", "record-check-in"]);

    // T60.2b — Day closes; Summary turn narrates strictly from the fact
    // bundle, never an Antistreak lead (T57).
    closeDay(store, CHAT, todayKey);

    const summaryAgent: SessionTurnAgent = {
      async generate() {
        const facts = (await tools.daySummaryFacts.execute!(
          { chatId: CHAT, dayKey: todayKey },
          toolCtx,
        )) as DaySummaryFacts;
        return {
          text: `Трезвых сегодня ${facts.soberMemberIds.length} — хорошо. Продолжаем.`,
        };
      },
    };

    const summaryResult = await runTurn(
      { hub, createAgent: () => summaryAgent },
      { kind: "deadline", chatId: CHAT, text: buildSummaryTurnInput(todayKey) },
    );

    expect(summaryResult.text).toContain("Трезвых сегодня 1");
    expect(readsAsScoreboard(summaryResult.text)).toBe(false);
    expect(toolCalls).toEqual([
      "resolve-day",
      "record-check-in",
      "day-summary-facts",
    ]);

    // T60.3 — a later progress question reads the same ledger via
    // fullStats, no Antistreak in an ordinary "как дела".
    const progressAgent: SessionTurnAgent = {
      async generate() {
        const stats = (await tools.fullStats.execute!(
          { chatId: CHAT, memberId: MEMBER },
          toolCtx,
        )) as FullStats;
        return {
          text: `Стрик: ${stats.streak}. Заморозка: ${stats.hasGraceToken ? "есть" : "нет"}.`,
        };
      },
    };

    const progressResult = await runTurn(
      { hub, createAgent: () => progressAgent },
      { kind: "message", chatId: CHAT, memberId: MEMBER, text: "как мой стрик?" },
    );

    expect(progressResult.text).toContain("Стрик: 1");
    expect(readsAsScoreboard(progressResult.text)).toBe(false);
    expect(toolCalls).toEqual([
      "resolve-day",
      "record-check-in",
      "day-summary-facts",
      "full-stats",
    ]);
  });
});
