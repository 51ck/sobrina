import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordCheckIn } from "./checkin.ts";
import { joinChecklist } from "./checklist.ts";
import { daySummaryFacts } from "./daysummary.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import { migrate } from "./migrate.ts";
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
    dir = mkdtempSync(join(tmpdir(), "sobri-daysummary-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T23.1 — daySummaryFacts (heroes/support partition)", () => {
  const { freshStore } = useMigratedStore();

  test("partitions sober vs slip Checklist members for the Day", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    joinChecklist(store, "chat-1", "member-2");
    joinChecklist(store, "chat-1", "member-3");

    ensureOpenDay(store, "chat-1", "2026-01-01");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-01", "sober");
    recordCheckIn(store, "chat-1", "member-2", "2026-01-01", "sober");
    recordCheckIn(store, "chat-1", "member-3", "2026-01-01", "slip");
    closeDay(store, "chat-1", "2026-01-01");

    const facts = daySummaryFacts(store, "chat-1", "2026-01-01");
    expect(facts.soberMemberIds.sort()).toEqual(["member-1", "member-2"]);
    expect(facts.slipMemberIds).toEqual(["member-3"]);
    expect(facts.checklistEmpty).toBe(false);
    expect(facts.quiet).toBe(false);
  });

  test("a member with no Check-in row appears in neither list", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    joinChecklist(store, "chat-1", "member-2");

    ensureOpenDay(store, "chat-1", "2026-01-02");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-02", "sober");
    // member-2 gets no Check-in row at all for this Day.

    const facts = daySummaryFacts(store, "chat-1", "2026-01-02");
    expect(facts.soberMemberIds).toEqual(["member-1"]);
    expect(facts.slipMemberIds).toEqual([]);
  });
});

describe("T23.2 — soft-line / quiet flag", () => {
  const { freshStore } = useMigratedStore();

  test("Checklist exists, nobody sober -> quiet true", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");

    ensureOpenDay(store, "chat-1", "2026-01-03");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-03", "slip");
    closeDay(store, "chat-1", "2026-01-03");

    const facts = daySummaryFacts(store, "chat-1", "2026-01-03");
    expect(facts.quiet).toBe(true);
  });

  test("empty Checklist -> quiet false, checklistEmpty true (nothing to be quiet about)", async () => {
    const store = await freshStore();
    const facts = daySummaryFacts(store, "chat-1", "2026-01-04");
    expect(facts.checklistEmpty).toBe(true);
    expect(facts.quiet).toBe(false);
    expect(facts.soberMemberIds).toEqual([]);
    expect(facts.slipMemberIds).toEqual([]);
  });
});

describe("T23.3 — bundle omits Antistreak rankings", () => {
  const { freshStore } = useMigratedStore();

  test("no antistreak-shaped field anywhere in the bundle", async () => {
    const store = await freshStore();
    joinChecklist(store, "chat-1", "member-1");
    ensureOpenDay(store, "chat-1", "2026-01-05");
    recordCheckIn(store, "chat-1", "member-1", "2026-01-05", "sober");
    closeDay(store, "chat-1", "2026-01-05");

    const facts = daySummaryFacts(store, "chat-1", "2026-01-05");
    const keys = Object.keys(facts).map((k) => k.toLowerCase());
    expect(keys.some((k) => k.includes("antistreak"))).toBe(false);
    expect(keys.some((k) => k.includes("rank"))).toBe(false);
    expect(keys.some((k) => k.includes("leaderboard"))).toBe(false);
  });
});
