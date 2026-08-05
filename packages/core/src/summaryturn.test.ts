/**
 * Day Summary narration (T57). See
 * .scratch/agent/issues/08-day-summary-narration.md, spec/stats.md (Voice),
 * spec/daily-rhythm.md (Day Summary).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { recordCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import {
  daySummaryFacts,
  formatDaySummaryFallback,
  type DaySummaryFacts,
} from "./daysummary.ts";
import {
  appendDiaryNote,
  resetChatMemoryLocksForTests,
} from "./memory.ts";
import { SessionHub } from "./session.ts";
import {
  buildSummaryTurnInput,
  buildTurnInstructions,
  daySummaryFallbackTurn,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { createSobriTools } from "./tools.ts";
import type { Store } from "./store.ts";
import {
  seedSameCalendarChat,
  toolCtx,
  traceToolCalls,
  useMigratedStore,
} from "./test-helpers.ts";
import { DAY_SUMMARY_POLICY } from "./turnpolicy.ts";

const CHAT = "chat-1";

/**
 * Antistreak-scoreboard wording the Summary must never reach for — the
 * word itself, plus the shapes it hides behind (streak-of-slips counts,
 * rankings, worst-performer framing).
 */
const ANTISTREAK_LANGUAGE = [
  "антистрик",
  "подряд",
  "рейтинг",
  "хуже всех",
  "серия срывов",
];

function readsAsScoreboard(text: string): boolean {
  const lower = text.toLowerCase();
  return ANTISTREAK_LANGUAGE.some((phrase) => lower.includes(phrase));
}

/** Two sober members, one slip, Day closed — the "facts with slips" case T57.4 asks for. */
function seedClosedDayWithSlips(store: Store): string {
  const { todayKey } = seedSameCalendarChat(store, CHAT);
  ensureOpenDay(store, CHAT, todayKey);
  for (const [member, intent] of [
    ["member-1", "sober"],
    ["member-2", "sober"],
    ["member-3", "slip"],
  ] as const) {
    joinChecklist(store, CHAT, member);
    recordCheckIn(store, CHAT, member, todayKey, intent);
  }
  closeDay(store, CHAT, todayKey);
  return todayKey;
}

/**
 * A fake agent narrating strictly from the fact bundle, as
 * {@link DAY_SUMMARY_POLICY} instructs: counts and a soft line, never
 * names, never a series.
 */
function summaryAgent(
  tools: ReturnType<typeof createSobriTools>,
  dayKey: string,
): SessionTurnAgent {
  return {
    async generate() {
      const facts = (await tools.daySummaryFacts.execute!(
        { chatId: CHAT, dayKey },
        toolCtx,
      )) as DaySummaryFacts;

      if (facts.checklistEmpty) {
        return { text: "Пока отмечаться некому — Чек-лист пустой." };
      }
      if (facts.quiet) {
        return { text: "Тихий день. Ничего страшного, идём дальше." };
      }
      return {
        text: `Трезвых сегодня ${facts.soberMemberIds.length} — хорошо. Кто оступился, тот просто продолжает завтра.`,
      };
    },
  };
}

describe("T57.2/T57.3 — Day Summary policy text", () => {
  test("T57.1 — facts come from the tool, not from memory", () => {
    expect(DAY_SUMMARY_POLICY).toContain("вызови daySummaryFacts");
    expect(DAY_SUMMARY_POLICY).toContain("Ничего не добавляй по памяти");
  });

  test("T57.2 — no Antistreak anywhere, and no reaching for fullStats to rebuild one", () => {
    expect(DAY_SUMMARY_POLICY).toContain("Не зови fullStats ради Сводки");
    expect(DAY_SUMMARY_POLICY).toContain("Антистрика в Сводке нет вообще");
  });

  test("T57.2 — no shame parade, and a soft line on a quiet Day", () => {
    expect(DAY_SUMMARY_POLICY).toContain("Никаких списков «кто сорвался»");
    expect(DAY_SUMMARY_POLICY).toContain("одна мягкая фраза без укора");
    expect(DAY_SUMMARY_POLICY).toContain("Не молчи");
  });

  test("T57.3 — auto-slip framed as fair ledger, with the late fix mentioned", () => {
    expect(DAY_SUMMARY_POLICY).toContain("честный учёт, а не приговор");
    expect(DAY_SUMMARY_POLICY).toContain("поздний фикс");
  });

  test("the turn input names the Day and points at the fact bundle", () => {
    const input = buildSummaryTurnInput("2026-03-02");
    expect(input).toContain("2026-03-02");
    expect(input).toContain("daySummaryFacts");
  });
});

describe("T57.4 — a Summary turn over facts with slips", () => {
  const { freshStore } = useMigratedStore("summaryturn");

  test("reads only the fact bundle and never builds a scoreboard", async () => {
    const store = await freshStore();
    const dayKey = seedClosedDayWithSlips(store);
    const { tools, toolCalls } = traceToolCalls(createSobriTools(store));

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => summaryAgent(tools, dayKey) },
      { kind: "deadline", chatId: CHAT, text: buildSummaryTurnInput(dayKey) },
    );

    // The strong claim: the only ledger read was the bundle, which by
    // construction (core T23) carries no Antistreak at all.
    expect(toolCalls).toEqual(["day-summary-facts"]);
    expect(toolCalls).not.toContain("full-stats");
    expect(readsAsScoreboard(result.text)).toBe(false);
    expect(result.text).toContain("Трезвых сегодня 2");
    // A Summary is a plain post — no buttons attached to it.
    expect(result.askWithOptions).toBeUndefined();
  });

  test("the fact bundle it narrates has no Antistreak field to leak", async () => {
    const store = await freshStore();
    const dayKey = seedClosedDayWithSlips(store);
    const facts = daySummaryFacts(store, CHAT, dayKey);
    expect(Object.keys(facts)).not.toContain("antistreak");
    expect(facts.slipMemberIds).toEqual(["member-3"]);
  });

  test("quiet Day: soft line, not silence and not a parade", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    ensureOpenDay(store, CHAT, todayKey);
    joinChecklist(store, CHAT, "member-1");
    recordCheckIn(store, CHAT, "member-1", todayKey, "slip");
    closeDay(store, CHAT, todayKey);

    const { tools } = traceToolCalls(createSobriTools(store));
    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => summaryAgent(tools, todayKey) },
      { kind: "deadline", chatId: CHAT, text: buildSummaryTurnInput(todayKey) },
    );

    expect(result.text).not.toBe("");
    expect(readsAsScoreboard(result.text)).toBe(false);
    expect(daySummaryFacts(store, CHAT, todayKey).quiet).toBe(true);
  });
});

describe("T64.6 — Summary turn instructions carry no Diary material", () => {
  const { freshStore } = useMigratedStore("summaryturn-no-diary");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("deadline instructions omit digest that could leak into the Summary", async () => {
    const store = await freshStore();
    await appendDiaryNote(
      store,
      CHAT,
      "2026-08-04",
      "Аня держится, хоть у неё суд",
    );
    const instructions = buildTurnInstructions(
      store,
      {
        kind: "deadline",
        chatId: CHAT,
        text: buildSummaryTurnInput("2026-08-05"),
      },
      new Date("2026-08-05T20:00:00Z"),
    );
    expect(instructions).toContain(DAY_SUMMARY_POLICY);
    expect(instructions).not.toContain("Дневник");
    expect(instructions).not.toContain("Аня держится");
    expect(instructions).not.toContain("суд");
  });
});

describe("T57 — plain factual fallback (turn failed)", () => {
  const { freshStore } = useMigratedStore("summaryturn-fallback");

  test("counts only, no names, no Antistreak", async () => {
    const store = await freshStore();
    const dayKey = seedClosedDayWithSlips(store);

    const turn = daySummaryFallbackTurn(store, CHAT, dayKey);

    expect(turn.text).toContain("Трезвые: 2");
    expect(turn.text).toContain("Оступились: 1");
    expect(turn.text).not.toContain("member-3");
    expect(readsAsScoreboard(turn.text)).toBe(false);
  });

  test("empty Checklist and quiet Day each get their own soft line", () => {
    const base = {
      chatId: CHAT,
      dayKey: "2026-03-02",
      soberMemberIds: [],
      slipMemberIds: [],
    };
    expect(
      formatDaySummaryFallback({ ...base, checklistEmpty: true, quiet: false }),
    ).toBe("Сегодня в Чек-листе никого не было.");
    expect(
      formatDaySummaryFallback({
        ...base,
        slipMemberIds: ["member-1"],
        checklistEmpty: false,
        quiet: true,
      }).toLowerCase(),
    ).toContain("тихий");
  });
});
