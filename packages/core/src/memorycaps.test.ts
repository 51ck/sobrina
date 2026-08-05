/**
 * T68 — caps enforcement. See
 * .scratch/memory/issues/07-caps-enforcement.md.
 */
import { describe, expect, test } from "bun:test";
import {
  CHAT_PROFILE_BUDGET_CHARS,
  DIARY_DAY_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
  estimateTokens,
} from "./memorybudget.ts";
import {
  ANTI_AMNESIA_KEEP_RATIO,
  enforceDiaryDayCap,
  enforceProfileCap,
  isSlipEpisodeLine,
} from "./memorycaps.ts";

describe("T68.1 — Profile cap compress-to-fit", () => {
  test("under budget passes through unchanged", () => {
    const body = "Серёга, на ты. Цель: 90 дней.";
    const result = enforceProfileCap(body, null, MEMBER_PROFILE_BUDGET_CHARS);
    expect(result.body).toBe(body);
    expect(result.overCapPersisted).toBe(false);
    expect(result.antiAmnesiaRejected).toBe(false);
  });

  test("over budget drops least-reinforced old lines; newest facts survive", () => {
    const previous = [
      "старый факт один про работу",
      "старый факт два про семью",
      "старый факт три про город",
    ].join("\n");
    const newest = "суд 14-го; открыто: спросить про собеседование";
    // Pad old lines so proposed exceeds a small budget.
    const paddedOld = previous
      .split("\n")
      .map((line) => line + " " + "х".repeat(40))
      .join("\n");
    const proposed = `${paddedOld}\n${newest}`;
    const budget = newest.length + 60;
    expect(proposed.length).toBeGreaterThan(budget);

    const result = enforceProfileCap(proposed, previous, budget);
    expect(result.body).toContain(newest);
    expect(result.body.length).toBeLessThanOrEqual(budget);
    expect(result.overCapPersisted).toBe(false);
    // Shared estimator: under-cap persist fits what T64 injects.
    expect(result.body.length).toBeLessThanOrEqual(budget);
    expect(estimateTokens(result.body)).toBeLessThanOrEqual(
      Math.ceil(budget / 2.5),
    );
  });

  test("still over after compress → persist and flag overCapPersisted", () => {
    const newest = "н".repeat(80);
    const previous = "стар";
    const proposed = `${"о".repeat(40)}\n${newest}`;
    const budget = 50;
    const result = enforceProfileCap(proposed, previous, budget);
    expect(result.body).toContain(newest);
    expect(result.body.length).toBeGreaterThan(budget);
    expect(result.overCapPersisted).toBe(true);
  });

  test("MEMBER and CHAT budgets are the write caps", () => {
    expect(MEMBER_PROFILE_BUDGET_CHARS).toBe(750);
    expect(CHAT_PROFILE_BUDGET_CHARS).toBe(500);
  });
});

describe("T68 budget — DIARY_DAY_BUDGET_CHARS", () => {
  test("starting per-Day Diary cap is the Phase-2 guess", () => {
    expect(DIARY_DAY_BUDGET_CHARS).toBe(2000);
  });
});

describe("T68.2 — Diary Day compaction", () => {
  test("under budget leaves notes byte-identical", () => {
    const notes = [
      { body: "утро", source: "sess:a" },
      { body: "вечер", source: "sess:b" },
    ];
    const result = enforceDiaryDayCap(notes, DIARY_DAY_BUDGET_CHARS);
    expect(result.compacted).toBe(false);
    expect(result.notes.map((n) => n.body)).toEqual(["утро", "вечер"]);
  });

  test("over cap rewrites oldest; newest note body untouched", () => {
    const newest = "свежий факт про суд завтра";
    const notes = [
      { body: "срыв вечером после ссоры " + "а".repeat(80), source: "s1" },
      { body: "ещё сорвался и выпил " + "б".repeat(80), source: "s2" },
      { body: newest, source: "s3" },
    ];
    const budget = newest.length + 40;
    expect(notes.reduce((s, n) => s + n.body.length, 0)).toBeGreaterThan(
      budget,
    );

    const result = enforceDiaryDayCap(notes, budget);
    expect(result.compacted).toBe(true);
    const last = result.notes[result.notes.length - 1]!;
    expect(last.body).toBe(newest);
    expect(result.notes.reduce((s, n) => s + n.body.length, 0)).toBeLessThanOrEqual(
      budget,
    );
  });

  test("compaction of one Day shape does not invent neighbour days", () => {
    const notes = [{ body: "только сегодня", source: "s1" }];
    const result = enforceDiaryDayCap(notes, 10);
    // Single note over cap: cannot drop the newest — persist as-is.
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]!.body).toBe("только сегодня");
  });
});

describe("T68.3 — post-compaction preservation", () => {
  test("dates, open promises, boundaries survive; slip prose drops first", () => {
    expect(isSlipEpisodeLine("сорвался после ссоры с женой")).toBe(true);
    expect(isSlipEpisodeLine("открыто: спросить у Ани")).toBe(false);

    const newest = "коротко ок";
    const notes = [
      {
        body: [
          "сорвался и выпил после работы " + "х".repeat(50),
          "суд 14-го",
          "открыто: спросить про собеседование",
          "граница: не обсуждать это при всех",
          "звать Серёга, на ты",
        ].join("\n"),
        source: "s1",
      },
      { body: newest, source: "s2" },
    ];
    const budget = newest.length + 120;
    const result = enforceDiaryDayCap(notes, budget);
    expect(result.compacted).toBe(true);
    const text = result.notes.map((n) => n.body).join("\n");
    expect(text).toContain("суд 14-го");
    expect(text).toContain("открыто: спросить про собеседование");
    expect(text).toContain("не обсуждать это при всех");
    expect(text).toContain("Серёга");
    expect(text).not.toMatch(/сорвался и выпил/);
    expect(result.preservationFailed).toBe(false);
  });
});

describe("T68.4 — anti-amnesia guard", () => {
  test("compress that drops more than half previous body is rejected", () => {
    const previous = "в".repeat(200);
    const newest = "NEWFACT";
    const proposed = `${previous}\n${newest}`;
    const budget = 30;
    const result = enforceProfileCap(proposed, previous, budget);
    expect(result.antiAmnesiaRejected).toBe(true);
    expect(ANTI_AMNESIA_KEEP_RATIO).toBe(0.5);
    // Compression rejected → full proposed kept (loud over-cap beats amnesia).
    expect(result.body).toBe(proposed);
    expect(result.overCapPersisted).toBe(true);
  });

  test("Chat Profile compress that removes Checklist member material is rejected", () => {
    const previous = [
      "тон спокойный",
      "Лёха: на ты, в группе давно",
      "Аня: на вы",
    ].join("\n");
    const proposed = [
      "тон спокойный " + "я".repeat(80),
      "Аня: на вы " + "я".repeat(80),
    ].join("\n");
    const budget = 40;
    const result = enforceProfileCap(proposed, previous, budget, {
      checklistLabels: ["Лёха", "Аня"],
    });
    expect(result.antiAmnesiaRejected).toBe(true);
    expect(result.body).toContain("Лёха");
  });
});
