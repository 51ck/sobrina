import { describe, expect, test } from "bun:test";
import { getCheckIn } from "./checkin.ts";
import { closeDay, ensureOpenDay } from "./day.ts";
import { appendDiaryNote } from "./memory.ts";
import { createSobriTools } from "./tools.ts";
import { grantGraceToken, hasGraceToken } from "./grace.ts";
import {
  seedSameCalendarChat,
  toolCtx as ctx,
  useMigratedStore,
} from "./test-helpers.ts";

describe("T24.1 — createSobriTools (register list)", () => {
  const { freshStore } = useMigratedStore("tools");

  test("returns every documented tool, each with an id and a description", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store, { chatId: "chat-1", kind: "message" });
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
      "recall-diary",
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

describe("T65.3 — recall tool registration", () => {
  const { freshStore } = useMigratedStore("tools-recall");

  test("description forbids inventing a memory on empty", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store, { chatId: "chat-1", kind: "message" });
    expect(tools.recallDiary.description).toContain("не выдумывай");
    expect(tools.recallDiary.description.toLowerCase()).toContain("пустой");
  });

  test("reminder and deadline turns omit recall", async () => {
    const store = await freshStore();
    for (const kind of ["reminder", "deadline"] as const) {
      const tools = createSobriTools(store, { chatId: "chat-1", kind });
      expect(
        Object.values(tools).map((t) => t.id),
      ).not.toContain("recall-diary");
    }
  });

  test("bound chatId — tool cannot return another chat's notes", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-a", "2026-03-01", "суд чата A");
    await appendDiaryNote(store, "chat-b", "2026-03-01", "суд чата B");
    const tools = createSobriTools(store, { chatId: "chat-b", kind: "message" });
    expect(tools.recallDiary).toBeDefined();
    const result = (await tools.recallDiary!.execute!(
      { query: "суд" },
      ctx,
    )) as { notes: Array<{ excerpt: string }>; empty: boolean };
    expect(result.notes.length).toBe(1);
    expect(result.notes[0]!.excerpt).toContain("чата B");
    expect(result.notes[0]!.excerpt).not.toContain("чата A");
  });
});

describe("T24.2/T24.5 — Check-in + Checklist tools (smoke: write visible in temp DB)", () => {
  const { freshStore } = useMigratedStore("tools");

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

    expect(result).toMatchObject({
      checkIn: { status: "sober" },
      // T55.3 — nothing was spent on this slip (no token was held), so no
      // refund may be claimed.
      graceTokenRefunded: false,
      hasGraceToken: false,
    });
  });

  test("T55.3 — correctCheckIn reports a real refund, and only a real one", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store);
    const { todayKey } = seedSameCalendarChat(store, "chat-1");
    grantGraceToken(store, "chat-1", "member-1");
    ensureOpenDay(store, "chat-1", todayKey);
    await tools.recordCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: todayKey, intent: "slip" },
      ctx,
    );
    expect(hasGraceToken(store, "chat-1", "member-1")).toBe(false);
    closeDay(store, "chat-1", todayKey);

    const fixed = await tools.correctCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: todayKey, intent: "sober" },
      ctx,
    );

    expect(fixed).toMatchObject({
      checkIn: { status: "sober", spentGraceToken: false },
      graceTokenRefunded: true,
      hasGraceToken: true,
    });
  });

  test("T55.3 — a member who already holds a token is not told one came back", async () => {
    // refundGraceToken is cap-1: the token is already present, so this
    // correction gives nothing back even though the old row spent one.
    const store = await freshStore();
    const tools = createSobriTools(store);
    const { todayKey } = seedSameCalendarChat(store, "chat-1");
    grantGraceToken(store, "chat-1", "member-1");
    ensureOpenDay(store, "chat-1", todayKey);
    await tools.recordCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: todayKey, intent: "slip" },
      ctx,
    );
    closeDay(store, "chat-1", todayKey);
    grantGraceToken(store, "chat-1", "member-1"); // re-earned meanwhile

    const fixed = await tools.correctCheckIn.execute!(
      { chatId: "chat-1", memberId: "member-1", dayKey: todayKey, intent: "sober" },
      ctx,
    );

    expect(fixed).toMatchObject({
      graceTokenRefunded: false,
      hasGraceToken: true,
    });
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
  const { freshStore } = useMigratedStore("tools");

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
    const result = await tools.resolveDay.execute!(
      { chatId: "chat-1", memberId: "member-1" },
      ctx,
    );
    expect(result).toHaveProperty("dayKey");
    // T54.3 — Day not opened yet, so an ordinary record opens it.
    expect(result).toMatchObject({ accepts: "record" });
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
      { chatId: "chat-1", memberId: "member-1", explicitDay: today },
      ctx,
    );

    // T54.3 — an open Day accepts recordCheckIn.
    expect(result).toEqual({ dayKey: today, accepts: "record" });
  });
});

describe("T24.4 — askWithOptions + daySummaryFacts tools", () => {
  const { freshStore } = useMigratedStore("tools");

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
