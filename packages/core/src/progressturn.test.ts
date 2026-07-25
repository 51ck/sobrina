/**
 * Progress and full stats narration (T58). See
 * .scratch/agent/issues/09-progress-full-stats-narration.md,
 * spec/stats.md (Full stats, Antistreak, Voice).
 */
import { describe, expect, test } from "bun:test";
import { recordCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { ensureOpenDay } from "./day.ts";
import { SessionHub } from "./session.ts";
import { runTurn, type SessionTurnAgent } from "./sessionturn.ts";
import { createSobriTools } from "./tools.ts";
import type { FullStats } from "./streak.ts";
import type { Store } from "./store.ts";
import {
  seedSameCalendarChat,
  toolCtx,
  traceToolCalls,
  useMigratedStore,
} from "./test-helpers.ts";
import { PROGRESS_POLICY } from "./turnpolicy.ts";

const CHAT = "chat-1";
const MEMBER = "member-1";

function seedStreak(store: Store): void {
  const { todayKey } = seedSameCalendarChat(store, CHAT);
  joinChecklist(store, CHAT, MEMBER);
  ensureOpenDay(store, CHAT, todayKey);
  recordCheckIn(store, CHAT, MEMBER, todayKey, "sober");
}

/** A fake agent that only ever says what {@link PROGRESS_POLICY} allows it to. */
function progressAgent(
  tools: ReturnType<typeof createSobriTools>,
  askedForEverything: boolean,
): SessionTurnAgent {
  return {
    async generate() {
      const stats = (await tools.fullStats.execute!(
        { chatId: CHAT, memberId: MEMBER },
        toolCtx,
      )) as FullStats;

      if (!askedForEverything) {
        return {
          text: `Стрик: ${stats.streak}. Заморозка: ${stats.hasGraceToken ? "есть" : "нет"}.`,
        };
      }
      return {
        text: [
          `Стрик: ${stats.streak}`,
          `Лучший стрик: ${stats.longestStreak}`,
          `Антистрик: ${stats.antistreak}`,
          `Заморозка: ${stats.hasGraceToken ? "есть" : "нет"}`,
          `Всего трезвых дней: ${stats.totalSoberDays} из ${stats.totalDays}`,
        ].join("\n"),
      };
    },
  };
}

describe("T58.1/T58.2/T58.3 — progress policy text", () => {
  test("T58.1 — numbers require fullStats first", () => {
    expect(PROGRESS_POLICY).toContain("вызови fullStats");
  });

  test("T58.2 — narrated fields are the bundle's fields, faithfully", () => {
    expect(PROGRESS_POLICY).toContain("hasGraceToken");
    expect(PROGRESS_POLICY).toContain("longestStreak");
  });

  test("T58.3 — Antistreak gated to explicit ask / full stats", () => {
    expect(PROGRESS_POLICY).toContain("Антистрик (antistreak) молчишь");
    expect(PROGRESS_POLICY).toContain("Полную статистику целиком не вываливаешь");
  });
});

describe("T58.4 — a progress turn over a mocked fullStats", () => {
  const { freshStore } = useMigratedStore("progressturn");

  test("plain streak question: tool numbers only, no Antistreak", async () => {
    const store = await freshStore();
    seedStreak(store);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => progressAgent(tools, false) },
      { kind: "message", chatId: CHAT, text: "какой у меня стрик?" },
    );

    expect(toolCalls).toEqual(["full-stats"]);
    expect(result.text).toContain("Стрик: 1");
    expect(result.text).toContain("Заморозка");
    expect(result.text.toLowerCase()).not.toContain("антистрик");
  });

  test("explicit full-stats ask: all bundle fields, Antistreak included", async () => {
    const store = await freshStore();
    seedStreak(store);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => progressAgent(tools, true) },
      { kind: "message", chatId: CHAT, text: "покажи всю статистику" },
    );

    expect(toolCalls).toEqual(["full-stats"]);
    expect(result.text).toContain("Стрик: 1");
    expect(result.text).toContain("Лучший стрик: 1");
    expect(result.text).toContain("Антистрик: 0");
    expect(result.text).toContain("Всего трезвых дней: 1 из 1");
  });
});
