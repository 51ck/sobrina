import { describe, expect, test } from "bun:test";
import { recordCheckIn } from "./checkin.ts";
import { resolveCheckInDay } from "./checkinday.ts";
import { joinChecklist } from "./checklist.ts";
import { closeDay, computeDayKey, ensureOpenDay, shiftDayKey } from "./day.ts";
import { getOrCreateChat, updateSettings } from "./settings.ts";
import type { Store } from "./store.ts";
import { seedSameCalendarChat, useMigratedStore } from "./test-helpers.ts";

const CHAT = "chat-1";
const MEMBER = "member-1";

describe("T54.3 — resolveCheckInDay pairs the Day with the verb it accepts", () => {
  const { freshStore } = useMigratedStore("checkinday");

  test("Day never opened: an ordinary record opens it", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    expect(resolveCheckInDay(store, CHAT, MEMBER)).toEqual({
      dayKey: todayKey,
      accepts: "record",
    });
  });

  test("open Day: record", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    ensureOpenDay(store, CHAT, todayKey);
    expect(resolveCheckInDay(store, CHAT, MEMBER)).toEqual({
      dayKey: todayKey,
      accepts: "record",
    });
  });

  test("closed Day inside the window, member has a row: correct", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    joinChecklist(store, CHAT, MEMBER);
    ensureOpenDay(store, CHAT, todayKey);
    recordCheckIn(store, CHAT, MEMBER, todayKey, "slip");
    closeDay(store, CHAT, todayKey);

    expect(resolveCheckInDay(store, CHAT, MEMBER, todayKey)).toEqual({
      dayKey: todayKey,
      accepts: "correct",
    });
  });

  test("closed Day inside the window, member has nothing recorded: none", async () => {
    // correctCheckIn would throw CheckInNotFoundError and recordCheckIn
    // would throw DayClosedError — "none" is the only honest answer, not
    // a verb the agent can be told to call.
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    ensureOpenDay(store, CHAT, todayKey);
    closeDay(store, CHAT, todayKey);

    expect(resolveCheckInDay(store, CHAT, MEMBER, todayKey)).toEqual({
      dayKey: todayKey,
      accepts: "none",
    });
  });

  test("previous Day still fixable is picked when today is not open", async () => {
    const store = await freshStore();
    const { todayKey } = seedSameCalendarChat(store, CHAT);
    const yesterday = shiftDayKey(todayKey, -1);
    joinChecklist(store, CHAT, MEMBER);
    ensureOpenDay(store, CHAT, yesterday);
    recordCheckIn(store, CHAT, MEMBER, yesterday, "slip");
    closeDay(store, CHAT, yesterday);

    // Yesterday's fence is today's Reminder at 20:00, so this only holds
    // before 20:00 chat-local; pin `now` instead of trusting the clock.
    const now = new Date(`${yesterday}T09:00:00Z`);
    expect(resolveCheckInDay(store, CHAT, MEMBER, undefined, now)).toEqual({
      dayKey: yesterday,
      accepts: "correct",
    });
  });

  test("a named Day that is neither open nor fixable comes back unclear", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, CHAT);
    expect(resolveCheckInDay(store, CHAT, MEMBER, "2020-01-01")).toEqual({
      unclear: true,
    });
  });
});

describe("T54.3 — unconfigured Reminder does not break the resolver", () => {
  const { freshStore } = useMigratedStore("checkinday-fence");

  test("closed Day with no reminderTime reads as not fixable instead of throwing", async () => {
    const store = await freshStore();
    // Default settings leave reminderTime null, so the ADR 0005 fence is
    // uncomputable — isLateFixAllowed throws LateFixFenceUnknownError and
    // this resolver must still answer.
    const settings = getOrCreateChat(store, CHAT);
    expect(settings.reminderTime).toBeNull();
    const todayKey = computeDayKey(settings, new Date());
    ensureOpenDay(store, CHAT, todayKey);
    closeDay(store, CHAT, todayKey);

    expect(resolveCheckInDay(store, CHAT, MEMBER, todayKey)).toEqual({
      unclear: true,
    });
  });

  test("an unrelated store failure still propagates", async () => {
    const store = await freshStore();
    seedSameCalendarChat(store, CHAT);
    const closed: Store = { ...store };
    store.close();
    expect(() => resolveCheckInDay(closed, CHAT, MEMBER)).toThrow();
  });
});

describe("T54.3 — settings-driven Day keys", () => {
  const { freshStore } = useMigratedStore("checkinday-tz");

  test("today's Day key follows the chat timezone, not the process one", async () => {
    const store = await freshStore();
    getOrCreateChat(store, CHAT);
    const settings = updateSettings(store, CHAT, {
      timezone: "Asia/Tokyo",
      reminderTime: "20:00",
      deadlineTime: "23:00",
    });
    // 22:00 UTC is already the next calendar day in Tokyo (+09:00).
    const now = new Date("2026-03-01T22:00:00Z");
    const resolved = resolveCheckInDay(store, CHAT, MEMBER, undefined, now);

    expect(resolved).toEqual({
      dayKey: computeDayKey(settings, now),
      accepts: "record",
    });
    expect(resolved).toMatchObject({ dayKey: "2026-03-02" });
  });
});
