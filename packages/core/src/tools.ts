/**
 * Mastra tool bindings (T24, verbs only). See
 * .scratch/core/issues/15-mastra-tool-bindings.md,
 * architecture.md (Mastra placement; durable verbs vs agent),
 * spec/agent.md (conflict rule).
 *
 * Every tool here is a thin, validated wrapper around an existing
 * durable verb — none of them invent behavior. `createSobriTools(store)`
 * closes over one open {@link Store} and returns the full register
 * list; MODEL_ID / provider wiring and the Character prompt pack are
 * agent board T50/T51, not here.
 *
 * Deliberately **not** exposed as tools: Deadline/Reminder actions
 * (`tick`, `closeDayAtDeadline`) — those are scheduler-driven (core
 * T21), not conversational; an agent tool that lets the model manually
 * fire a Deadline would let narrative bypass the ledger's own timing,
 * which is exactly what spec/agent.md's conflict rule rules out.
 */
import { correctCheckIn, isLateFixAllowed } from "./latefix.ts";
import {
  createAskWithOptions,
  type AskOption,
} from "./askwithoptions.ts";
import { joinAndRecordCheckIn, type CheckInIntent } from "./checkin.ts";
import {
  joinChecklist,
  leaveChecklist,
  removeFromChecklist,
} from "./checklist.ts";
import { computeDayKey, getDay, shiftDayKey, type DayKey } from "./day.ts";
import { daySummaryFacts } from "./daysummary.ts";
import { resolveDay, type DayResolutionResult } from "./dayresolution.ts";
import {
  getOrCreateChat,
  updateSettings,
  type ChatSettingsPatch,
} from "./settings.ts";
import { fullStats } from "./streak.ts";
import type { Store } from "./store.ts";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

const checkInIntentSchema = z.enum(["sober", "slip"]);

/**
 * Store-backed Day resolution (T24.3): gathers what the pure {@link
 * resolveDay} (T19) needs from the ledger — the currently open Day, the
 * previous Day and its late-fix fixability, and (when supplied) the
 * explicit day's fixability — then applies the four-branch order.
 * "Previous Day" is the calendar day immediately before today's
 * resolved Day key; if it was never opened it is treated as absent
 * rather than fixable.
 */
function resolveDayForChat(
  store: Store,
  chatId: string,
  explicitDay?: DayKey,
  now: Date = new Date(),
): DayResolutionResult {
  const settings = getOrCreateChat(store, chatId);
  const todayKey = computeDayKey(settings, now);
  const todayRow = getDay(store, chatId, todayKey);
  const openDay = todayRow?.status === "open" ? todayKey : null;

  const previousKey = shiftDayKey(todayKey, -1);
  const previousRow = getDay(store, chatId, previousKey);
  const previousDay = previousRow ? previousKey : null;
  const previousDayFixable = previousRow
    ? isLateFixAllowed(store, chatId, previousKey, now)
    : false;

  // An explicit day is fixable if it's still open (an ordinary T14
  // record, not a late fix) OR it's closed but still within the
  // late-fix window — isLateFixAllowed alone only covers the second
  // case (it returns false for an open Day), so checking it alone
  // would wrongly mark "today" as unfixable.
  const explicitDayFixable =
    explicitDay !== undefined
      ? getDay(store, chatId, explicitDay)?.status === "open" ||
        isLateFixAllowed(store, chatId, explicitDay, now)
      : undefined;

  return resolveDay({
    settings,
    now,
    explicitDay,
    explicitDayFixable,
    openDay,
    previousDay,
    previousDayFixable,
  });
}

/** T24.1/T24.2 — Check-in record + correct, Checklist join/leave/remove. */
function checkInAndChecklistTools(store: Store) {
  return {
    recordCheckIn: createTool({
      id: "record-check-in",
      description:
        "Record a sober or slip Check-in for a Checklist member on the currently open Day. Joins the Checklist first if the member isn't on it yet.",
      inputSchema: z.object({
        chatId: z.string(),
        memberId: z.string(),
        dayKey: z.string(),
        intent: checkInIntentSchema,
      }),
      execute: async ({ chatId, memberId, dayKey, intent }) =>
        joinAndRecordCheckIn(
          store,
          chatId,
          memberId,
          dayKey,
          intent as CheckInIntent,
        ),
    }),

    correctCheckIn: createTool({
      id: "correct-check-in",
      description:
        "Correct a Check-in during the late-fix period (after the Day closed, until the chat's next Reminder). Refunds a spent Grace Token when correcting to sober.",
      inputSchema: z.object({
        chatId: z.string(),
        memberId: z.string(),
        dayKey: z.string(),
        intent: checkInIntentSchema,
      }),
      execute: async ({ chatId, memberId, dayKey, intent }) =>
        correctCheckIn(
          store,
          chatId,
          memberId,
          dayKey,
          intent as CheckInIntent,
        ),
    }),

    joinChecklist: createTool({
      id: "join-checklist",
      description: "Add a member to the chat's Checklist. Idempotent.",
      inputSchema: z.object({ chatId: z.string(), memberId: z.string() }),
      execute: async ({ chatId, memberId }) =>
        joinChecklist(store, chatId, memberId),
    }),

    leaveChecklist: createTool({
      id: "leave-checklist",
      description: "Remove a member from the chat's Checklist (self-leave).",
      inputSchema: z.object({ chatId: z.string(), memberId: z.string() }),
      execute: async ({ chatId, memberId }) =>
        leaveChecklist(store, chatId, memberId),
    }),

    removeFromChecklist: createTool({
      id: "remove-from-checklist",
      description:
        "Remove a member from the chat's Checklist via the admin-remove path.",
      inputSchema: z.object({ chatId: z.string(), memberId: z.string() }),
      execute: async ({ chatId, memberId }) =>
        removeFromChecklist(store, chatId, memberId),
    }),
  };
}

/** T24.3 — settings get/update, fullStats, Day resolution. */
function settingsStatsAndDayTools(store: Store) {
  return {
    getSettings: createTool({
      id: "get-settings",
      description:
        "Read a chat's Reminder, Deadline, timezone, Grace Token N, and Character settings. Ensures the chat exists first (returns defaults for a brand-new chat rather than erroring).",
      inputSchema: z.object({ chatId: z.string() }),
      execute: async ({ chatId }) => getOrCreateChat(store, chatId),
    }),

    updateSettings: createTool({
      id: "update-settings",
      description:
        "Patch a chat's Reminder, Deadline, timezone, or Grace Token N. Omitted fields stay unchanged.",
      inputSchema: z.object({
        chatId: z.string(),
        reminderTime: z.string().nullable().optional(),
        deadlineTime: z.string().nullable().optional(),
        timezone: z.string().optional(),
        graceTokenN: z.number().optional(),
      }),
      execute: async ({ chatId, ...patch }) =>
        updateSettings(store, chatId, patch as ChatSettingsPatch),
    }),

    fullStats: createTool({
      id: "full-stats",
      description:
        "Read a member's full stats: current Streak, Antistreak, Longest Streak, Grace Token presence, and totals. Antistreak is only ever surfaced when the agent explicitly asked for full stats — never in Reminder/Summary narration.",
      inputSchema: z.object({ chatId: z.string(), memberId: z.string() }),
      execute: async ({ chatId, memberId }) =>
        fullStats(store, chatId, memberId),
    }),

    resolveDay: createTool({
      id: "resolve-day",
      description:
        "Resolve which Day a Check-in targets: explicit fixable day, else the open Day, else the previous Day if still fixable, else the current/upcoming Day. Returns { unclear: true } when the agent must ask a clarifying question instead of guessing.",
      inputSchema: z.object({
        chatId: z.string(),
        explicitDay: z.string().optional(),
      }),
      execute: async ({ chatId, explicitDay }) =>
        resolveDayForChat(store, chatId, explicitDay),
    }),
  };
}

/** T24.4 — askWithOptions passthrough, daySummaryFacts. */
function askWithOptionsAndSummaryTools(store: Store) {
  return {
    askWithOptions: createTool({
      id: "ask-with-options",
      description:
        "Build a validated closed-choice request (channel-agnostic — Telegram renders it as buttons). Rejects any label over the caption max rather than truncating it.",
      inputSchema: z.object({
        options: z.array(z.object({ id: z.string(), label: z.string() })),
        allowSkip: z.boolean().optional(),
        allowReject: z.boolean().optional(),
      }),
      execute: async ({ options, allowSkip, allowReject }) =>
        createAskWithOptions(options as AskOption[], {
          allowSkip,
          allowReject,
        }),
    }),

    daySummaryFacts: createTool({
      id: "day-summary-facts",
      description:
        "Read the Day Summary fact bundle for a closed Day: sober/slip member ids, whether the Checklist is empty, and the quiet-Day soft-line flag. Never includes Antistreak.",
      inputSchema: z.object({ chatId: z.string(), dayKey: z.string() }),
      execute: async ({ chatId, dayKey }) =>
        daySummaryFacts(store, chatId, dayKey),
    }),
  };
}

/** T24.1 — full tool register list for one open Store. */
export function createSobriTools(store: Store) {
  return {
    ...checkInAndChecklistTools(store),
    ...settingsStatsAndDayTools(store),
    ...askWithOptionsAndSummaryTools(store),
  };
}

export type SobriTools = ReturnType<typeof createSobriTools>;
