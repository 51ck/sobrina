/**
 * T64.1 — char budgets + shared estimator. See
 * .scratch/memory/issues/03-turn-injection-budget.md.
 */
import { describe, expect, test } from "bun:test";
import {
  CHARS_PER_TOKEN,
  CHAT_PROFILE_BUDGET_CHARS,
  DIGEST_BUDGET_CHARS,
  DIGEST_MAX_DAYS,
  DIARY_DAY_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
  RECALL_MAX_RESULTS,
  RECALL_RESULT_BUDGET_CHARS,
  RECALL_WINDOW_RADIUS_CHARS,
  ROSTER_PER_MEMBER_BUDGET_CHARS,
  SESSION_HISTORY_BUDGET_CHARS,
  estimateTokens,
} from "./memorybudget.ts";

describe("T64.1 — budget constants and estimateTokens", () => {
  test("CHARS_PER_TOKEN is the documented conservative divisor", () => {
    expect(CHARS_PER_TOKEN).toBe(2.5);
  });

  test("estimateTokens ceil-divides by CHARS_PER_TOKEN", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a")).toBe(1);
    expect(estimateTokens("аб")).toBe(1);
    expect(estimateTokens("абвгд")).toBe(2);
  });

  test("RU fixture pin — divisor change is a deliberate edit", () => {
    // 23 chars → ceil(23 / 2.5) = 10. Future divisor bumps must update
    // this expected value on purpose.
    const fixture = "Серёга держится сегодня";
    expect(fixture.length).toBe(23);
    expect(estimateTokens(fixture)).toBe(10);
  });

  test("starting budgets sit at the upper end of spec ranges", () => {
    expect(MEMBER_PROFILE_BUDGET_CHARS).toBe(750);
    expect(CHAT_PROFILE_BUDGET_CHARS).toBe(500);
    expect(DIGEST_BUDGET_CHARS).toBe(1500);
    expect(DIARY_DAY_BUDGET_CHARS).toBe(2000);
    expect(ROSTER_PER_MEMBER_BUDGET_CHARS).toBe(100);
    expect(DIGEST_MAX_DAYS).toBe(7);
    expect(SESSION_HISTORY_BUDGET_CHARS).toBe(8000);
    expect(RECALL_RESULT_BUDGET_CHARS).toBe(2250);
    expect(RECALL_MAX_RESULTS).toBe(5);
    expect(RECALL_WINDOW_RADIUS_CHARS).toBe(100);
  });
});
