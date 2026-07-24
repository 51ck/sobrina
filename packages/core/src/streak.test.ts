import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import { grantGraceToken } from "./grace.ts";
import { migrate } from "./migrate.ts";
import {
  computeAntistreak,
  computeLongestStreak,
  computeStreak,
  fullStats,
} from "./streak.ts";
import { openStore, type Store } from "./store.ts";

/** Shared temp DB harness — mirrors checkin.test.ts / day.test.ts pattern. */
function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-streak-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T18.1 — computeStreak (pure walk)", () => {
  test("counts consecutive sober days from the end", () => {
    expect(computeStreak(["sober", "sober", "sober"])).toBe(3);
  });

  test("minor_slip is non-counting and non-breaking", () => {
    expect(computeStreak(["sober", "minor_slip", "sober"])).toBe(2);
  });

  test("major_slip breaks the streak at that point", () => {
    expect(computeStreak(["sober", "sober", "major_slip", "sober"])).toBe(1);
  });

  test("major_slip as the last day gives streak 0", () => {
    expect(computeStreak(["sober", "sober", "major_slip"])).toBe(0);
  });

  test("empty history gives streak 0", () => {
    expect(computeStreak([])).toBe(0);
  });
});

describe("T18.2 — computeAntistreak (pure walk)", () => {
  test("counts consecutive slip days from the end", () => {
    expect(computeAntistreak(["sober", "minor_slip", "major_slip"])).toBe(2);
  });

  test("counts both slip classes", () => {
    expect(computeAntistreak(["major_slip", "minor_slip"])).toBe(2);
  });

  test("stops at the first sober day", () => {
    expect(computeAntistreak(["minor_slip", "sober", "major_slip"])).toBe(1);
  });

  test("empty history gives antistreak 0", () => {
    expect(computeAntistreak([])).toBe(0);
  });
});

describe("T18.3 — computeLongestStreak (pure walk)", () => {
  test("finds the best run, not just the current tail", () => {
    expect(
      computeLongestStreak([
        "sober",
        "sober",
        "sober",
        "major_slip",
        "sober",
      ]),
    ).toBe(3);
  });

  test("minor_slip does not reset the running count", () => {
    expect(
      computeLongestStreak(["sober", "minor_slip", "sober", "sober"]),
    ).toBe(3);
  });

  test("empty history gives longest 0", () => {
    expect(computeLongestStreak([])).toBe(0);
  });
});

describe("T18.4 — fullStats bundle", () => {
  const { freshStore } = useMigratedStore();

  test("bundles streak, antistreak, longest, grace token, totals from real history", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");

    ensureOpenDay(store, "chat-1", "2026-01-01");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-01", "sober");
    closeDay(store, "chat-1", "2026-01-01");

    ensureOpenDay(store, "chat-1", "2026-01-02");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-02", "sober");
    closeDay(store, "chat-1", "2026-01-02");

    ensureOpenDay(store, "chat-1", "2026-01-03");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-03", "slip"); // no token -> major_slip
    closeDay(store, "chat-1", "2026-01-03");

    ensureOpenDay(store, "chat-1", "2026-01-04");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-04", "sober");
    closeDay(store, "chat-1", "2026-01-04");

    const stats = fullStats(store, "chat-1", "member-1");
    expect(stats.streak).toBe(1);
    expect(stats.longestStreak).toBe(2);
    expect(stats.antistreak).toBe(0);
    expect(stats.hasGraceToken).toBe(false);
    expect(stats.totalSoberDays).toBe(3);
    expect(stats.totalDays).toBe(4);
  });

  test("hasGraceToken reflects the live grace_tokens row even with no history", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    grantGraceToken(store, "chat-1", "member-1");

    const stats = fullStats(store, "chat-1", "member-1");
    expect(stats.hasGraceToken).toBe(true);
    expect(stats.totalDays).toBe(0);
    expect(stats.streak).toBe(0);
  });
});

describe("T18.5 — theme close-out: shielded slip + break + antistreak matrix", () => {
  const { freshStore } = useMigratedStore();

  test("a shielded minor_slip preserves Streak end-to-end through recordCheckIn", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    grantGraceToken(store, "chat-1", "member-1");

    ensureOpenDay(store, "chat-1", "2026-02-01");
    recordCheckIn(store, "chat-1", "member-1", "2026-02-01", "sober");
    closeDay(store, "chat-1", "2026-02-01");

    ensureOpenDay(store, "chat-1", "2026-02-02");
    recordCheckIn(store, "chat-1", "member-1", "2026-02-02", "slip"); // token spent -> minor_slip
    closeDay(store, "chat-1", "2026-02-02");

    ensureOpenDay(store, "chat-1", "2026-02-03");
    recordCheckIn(store, "chat-1", "member-1", "2026-02-03", "sober");
    closeDay(store, "chat-1", "2026-02-03");

    const stats = fullStats(store, "chat-1", "member-1");
    expect(stats.streak).toBe(2); // day1 + day3; day2 shielded, non-counting
    expect(stats.antistreak).toBe(0); // day3 is sober, breaks antistreak too
  });

  test("major_slip breaks Streak end-to-end through recordCheckIn", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    // no token granted -> slip resolves to major_slip

    ensureOpenDay(store, "chat-1", "2026-03-01");
    recordCheckIn(store, "chat-1", "member-1", "2026-03-01", "sober");
    closeDay(store, "chat-1", "2026-03-01");

    ensureOpenDay(store, "chat-1", "2026-03-02");
    recordCheckIn(store, "chat-1", "member-1", "2026-03-02", "slip");
    closeDay(store, "chat-1", "2026-03-02");

    const stats = fullStats(store, "chat-1", "member-1");
    expect(stats.streak).toBe(0);
    expect(stats.antistreak).toBe(1);
  });

  test("antistreak counts both slip classes consecutively", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    grantGraceToken(store, "chat-1", "member-1");

    ensureOpenDay(store, "chat-1", "2026-04-01");
    recordCheckIn(store, "chat-1", "member-1", "2026-04-01", "slip"); // token -> minor_slip
    closeDay(store, "chat-1", "2026-04-01");

    ensureOpenDay(store, "chat-1", "2026-04-02");
    recordCheckIn(store, "chat-1", "member-1", "2026-04-02", "slip"); // no token now -> major_slip
    closeDay(store, "chat-1", "2026-04-02");

    const stats = fullStats(store, "chat-1", "member-1");
    expect(stats.antistreak).toBe(2);
    expect(stats.streak).toBe(0);
  });
});
