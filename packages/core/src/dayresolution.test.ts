import { describe, expect, test } from "bun:test";
import { resolveDay } from "./dayresolution.ts";

const settings = {
  timezone: "UTC",
  reminderTime: "09:00",
  deadlineTime: "21:00",
};

describe("T19.1/T19.2 — resolveDay (input shape + resolution order)", () => {
  test("branch 1: explicit day, fixable -> that day", () => {
    const result = resolveDay({
      settings,
      explicitDay: "2026-07-20",
      explicitDayFixable: true,
      openDay: "2026-07-22",
    });
    expect(result).toEqual({ dayKey: "2026-07-20" });
  });

  test("branch 2: no explicit day, open Day present -> open Day", () => {
    const result = resolveDay({
      settings,
      openDay: "2026-07-22",
      previousDay: "2026-07-21",
      previousDayFixable: true,
    });
    expect(result).toEqual({ dayKey: "2026-07-22" });
  });

  test("branch 3: no explicit day, no open Day, previous Day fixable -> previous Day", () => {
    const result = resolveDay({
      settings,
      openDay: null,
      previousDay: "2026-07-21",
      previousDayFixable: true,
    });
    expect(result).toEqual({ dayKey: "2026-07-21" });
  });

  test("branch 4: nothing else applies -> current/upcoming calendar Day", () => {
    const result = resolveDay({
      settings,
      openDay: null,
      previousDay: null,
      now: new Date("2026-07-22T12:00:00Z"),
    });
    expect(result).toEqual({ dayKey: "2026-07-22" });
  });

  test("branch 4: previous Day present but no longer fixable -> falls through to upcoming", () => {
    const result = resolveDay({
      settings,
      openDay: null,
      previousDay: "2026-07-21",
      previousDayFixable: false,
      now: new Date("2026-07-22T12:00:00Z"),
    });
    expect(result).toEqual({ dayKey: "2026-07-22" });
  });
});

describe("T19.3 — unclear case", () => {
  test("explicit day named but no longer fixable -> unclear, does not guess another Day", () => {
    const result = resolveDay({
      settings,
      explicitDay: "2026-07-10",
      explicitDayFixable: false,
      openDay: "2026-07-22",
      previousDay: "2026-07-21",
      previousDayFixable: true,
    });
    expect(result).toEqual({ unclear: true });
  });
});
