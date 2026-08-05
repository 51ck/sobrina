/**
 * Capped Diary recall (T65). See
 * .scratch/memory/issues/08-capped-recall-tool.md, spec/memory.md
 * (Recall), ADR 0007.
 *
 * Seam: `recallDiary` — query + optional period → capped dated windows.
 * Matcher is crude Russian prefix (documented); Phase 3 may replace it.
 */
import { describe, expect, test } from "bun:test";
import { appendDiaryNote } from "./memory.ts";
import {
  RECALL_MAX_RESULTS,
  RECALL_RESULT_BUDGET_CHARS,
  normalizeRecallText,
  recallDiary,
  tokenizeRecallQuery,
} from "./memoryrecall.ts";
import { useMigratedStore } from "./test-helpers.ts";

describe("T65.1 — normalized prefix matcher", () => {
  const { freshStore } = useMigratedStore("memory-recall");

  test("inflected query «на суде» finds stored «суд»", async () => {
    const store = await freshStore();
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-03-10",
      "Кирилл рассказал про суд по правам",
    );
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-03-11",
      "говорили про ремонт на кухне",
    );

    const result = recallDiary(store, "chat-1", "на суде");
    expect(result.notes.length).toBe(1);
    expect(result.notes[0]!.dayKey).toBe("2026-03-10");
    expect(result.notes[0]!.excerpt.toLowerCase()).toContain("суд");
  });

  test("ё/е folding matches both directions", async () => {
    const store = await freshStore();
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-04-01",
      "Серёга держится, завтра собеседование",
    );

    const byYo = recallDiary(store, "chat-1", "серега");
    expect(byYo.notes.length).toBe(1);
    expect(byYo.notes[0]!.excerpt.toLowerCase()).toMatch(/сер[её]га/);

    const byE = recallDiary(store, "chat-1", "серёга");
    expect(byE.notes.length).toBe(1);
  });

  test("inflected «триггеры» finds stored «триггер»", async () => {
    const store = await freshStore();
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-05-02",
      "сам назвал триггер — ссора после работы",
    );
    const result = recallDiary(store, "chat-1", "триггеры");
    expect(result.notes.length).toBe(1);
    expect(result.notes[0]!.excerpt.toLowerCase()).toContain("триггер");
  });

  test("period filter keeps only Days in range", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-01-01", "старый суд");
    await appendDiaryNote(store, "chat-1", "2026-06-01", "свежий суд");

    const result = recallDiary(store, "chat-1", "суд", {
      fromDayKey: "2026-05-01",
      toDayKey: "2026-12-31",
    });
    expect(result.notes.map((n) => n.dayKey)).toEqual(["2026-06-01"]);
  });

  test("normalize folds ё and strips punctuation", () => {
    expect(normalizeRecallText("Судё!!!")).toBe("суде");
    expect(tokenizeRecallQuery("на суде?")).toEqual(["суде"]);
  });

  test("ranks by distinct tokens matched, then newest Day", async () => {
    const store = await freshStore();
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-02-01",
      "только про суд вскользь",
    );
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-01-15",
      "суд по правам и триггеры после ссоры",
    );

    const result = recallDiary(store, "chat-1", "суд триггеры");
    expect(result.notes[0]!.dayKey).toBe("2026-01-15");
    expect(result.notes[0]!.score).toBeGreaterThan(result.notes[1]!.score);
  });
});

describe("T65.2 — hard caps and match window", () => {
  const { freshStore } = useMigratedStore("memory-recall-caps");

  test("returns at most RECALL_MAX_RESULTS notes", async () => {
    const store = await freshStore();
    for (let i = 1; i <= 12; i += 1) {
      const day = `2026-03-${String(i).padStart(2, "0")}`;
      await appendDiaryNote(store, "chat-1", day, `заметка про суд номер ${String(i)}`);
    }

    const result = recallDiary(store, "chat-1", "суд");
    expect(result.notes.length).toBeLessThanOrEqual(RECALL_MAX_RESULTS);
    expect(RECALL_MAX_RESULTS).toBe(5);
  });

  test("total excerpt size stays under recall budget", async () => {
    const store = await freshStore();
    const pad = "слово ".repeat(80);
    for (let i = 1; i <= 8; i += 1) {
      const day = `2026-04-${String(i).padStart(2, "0")}`;
      await appendDiaryNote(
        store,
        "chat-1",
        day,
        `${pad}суд в середине длинной заметки ${pad}`,
      );
    }

    const result = recallDiary(store, "chat-1", "суд");
    const total = result.notes.reduce((n, note) => n + note.excerpt.length, 0);
    expect(total).toBeLessThanOrEqual(RECALL_RESULT_BUDGET_CHARS);
  });

  test("matched span is visible in every result window", async () => {
    const store = await freshStore();
    const head = "аааа ".repeat(40);
    const tail = " бbbb".repeat(40);
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-05-01",
      `${head}важный суд по делу${tail}`,
    );

    const result = recallDiary(store, "chat-1", "суде");
    expect(result.notes.length).toBe(1);
    expect(result.notes[0]!.excerpt.toLowerCase()).toContain("суд");
    // Truncating from the head would keep only аааа… and drop the match.
    expect(result.notes[0]!.excerpt.startsWith("аааа аааа")).toBe(false);
  });
});

describe("T65.6 / T65.7 — chat scope and empty path", () => {
  const { freshStore } = useMigratedStore("memory-recall-scope");

  test("another chat's notes are never returned", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-a", "2026-03-01", "секретный суд чата A");
    await appendDiaryNote(store, "chat-b", "2026-03-01", "суд чата B");

    const result = recallDiary(store, "chat-b", "суд");
    expect(result.notes.length).toBe(1);
    expect(result.notes[0]!.excerpt).toContain("чата B");
    expect(result.notes[0]!.excerpt).not.toContain("чата A");
  });

  test("empty result is first-class, not an error", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-03-01", "говорили про ремонт");

    const result = recallDiary(store, "chat-1", "космонавт");
    expect(result.notes).toEqual([]);
    expect(result.empty).toBe(true);
  });
});
