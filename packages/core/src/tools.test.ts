import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestContext } from "@mastra/core/request-context";
import { getCheckIn } from "./checkin.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import { migrate } from "./migrate.ts";
import { openStore, type Store } from "./store.ts";
import { createSobriTools } from "./tools.ts";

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
    dir = mkdtempSync(join(tmpdir(), "sobri-tools-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

/** Minimal execution context — no live model, mocked tool exec (T24 Done-when). */
const ctx = { requestContext: new RequestContext() };

describe("T24.1 — createSobriTools (register list)", () => {
  const { freshStore } = useMigratedStore();

  test("returns every documented tool, each with an id and a description", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const expectedIds = [
      "record-check-in",
      "correct-check-in",
      "join-checklist",
      "leave-checklist",
      "remove-from-checklist",
      "get-settings",
      "update-settings",
      "full-stats",
      "resolve-day",
      "ask-with-options",
      "day-summary-facts",
    ];
    for (const key of Object.keys(tools) as (keyof typeof tools)[]) {
      expect(tools[key].id).toBeTruthy();
      expect(tools[key].description).toBeTruthy();
    }
    expect(Object.values(tools).map((t) => t.id).sort()).toEqual(
      expectedIds.sort(),
    );
  });
});

describe("T24.2/T24.5 — Check-in + Checklist tools (smoke: write visible in temp DB)", () => {
  const { freshStore } = useMigratedStore();

  test("recordCheckIn tool writes a row visible via getCheckIn", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);

    const result = await tools.recordCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: "2026-01-01", intent: "sober" },
      ctx,
    );

    expect((result as { status: string }).status).toBe("sober");
    const row = getCheckIn(store, "chat-1", "member-1", "2026-01-01");
    expect(row?.status).toBe("sober");
  });

  test("correctCheckIn tool corrects a closed Day within the late-fix period", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    await tools.getSettings.execute!({ chatId: "chat-1" }, ctx); // ensures the chat exists
    await tools.updateSettings.execute!(
      { chatId: "chat-1", reminderTime: "09:00" },
      ctx,
    );
    // Must be "today" (UTC, matching the default timezone) — the
    // late-fix fence is relative to the real clock, so a fixed past
    // date would already be past its next-Reminder fence.
    const today = new Date().toISOString().slice(0, 10);
    ensureOpenDay(store, "chat-1", today);
    await tools.recordCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: today, intent: "slip" },
      ctx,
    );
    closeDay(store, "chat-1", today);

    const result = await tools.correctCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: today, intent: "sober" },
      ctx,
    );

    expect((result as { status: string }).status).toBe("sober");
  });

  test("join/leave/removeFromChecklist tools round-trip membership", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);

    await tools.joinChecklist.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    await tools.leaveChecklist.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    await tools.joinChecklist.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    await tools.removeFromChecklist.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    // No throw across the round-trip is the smoke here; checklist.test.ts
    // already locks the membership matrix in detail.
  });
});

describe("T24.3 — settings/stats/Day resolution tools", () => {
  const { freshStore } = useMigratedStore();

  test("getSettings / updateSettings tools round-trip", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);

    const defaults = await tools.getSettings.execute!(
      { chatId: "chat-1" },
      ctx,
    );
    expect((defaults as { graceTokenN: number }).graceTokenN).toBe(3);

    const updated = await tools.updateSettings.execute!(
      { chatId: "chat-1", reminderTime: "09:00" },
      ctx,
    );
    expect((updated as { reminderTime: string | null }).reminderTime).toBe(
      "09:00",
    );
  });

  test("fullStats tool returns a bundle without an Antistreak field name collision with rankings", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const stats = await tools.fullStats.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    expect(stats).toMatchObject({ streak: 0, antistreak: 0, longestStreak: 0 });
  });

  test("resolveDay tool falls back to the current/upcoming Day when nothing else applies", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const result = await tools.resolveDay.execute!({ chatId: "chat-1" }, ctx);
    expect(result).toHaveProperty("dayKey");
  });

  test("resolveDay tool accepts an explicit day that is still open (not yet closed)", async () => {
    // Regression: explicitDayFixable must not rely on isLateFixAllowed
    // alone, since that returns false for an open Day (it only covers
    // the closed-but-within-window case) — an open explicit day should
    // resolve, not come back unclear.
    const store = await freshStore();
    const tools = createSobriTools(store);
    const today = new Date().toISOString().slice(0, 10);
    ensureOpenDay(store, "chat-1", today);

    const result = await tools.resolveDay.execute!(
      { chatId: "chat-1", explicitDay: today },
      ctx,
    );

    expect(result).toEqual({ dayKey: today });
  });
});

describe("T24.4 — askWithOptions + daySummaryFacts tools", () => {
  const { freshStore } = useMigratedStore();

  test("askWithOptions tool builds a validated request", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const request = await tools.askWithOptions.execute!(
      { options: [{ id: "sober", label: "Красавчик" }] },
      ctx,
    );
    expect(request).toMatchObject({ allowSkip: false, allowReject: false });
  });

  test("askWithOptions tool rejects an over-long label", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    await expect(
      tools.askWithOptions.execute!(
        { options: [{ id: "a", label: "x".repeat(65) }] },
        ctx,
      ),
    ).rejects.toThrow();
  });

  test("daySummaryFacts tool reads the fact bundle, no Antistreak field", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const facts = await tools.daySummaryFacts.execute!(
      { chatId: "chat-1", dayKey: "2026-01-03" },
      ctx,
    );
    expect(facts).toMatchObject({ checklistEmpty: true, quiet: false });
    expect(Object.keys(facts as object).join()).not.toContain("antistreak");
  });
});
