/**
 * Mastra tool bindings (T24, verbs only). See
 * .scratch/core/issues/15-mastra-tool-bindings.md,
 * architecture.md (Mastra placement; durable verbs vs agent),
 * spec/agent.md (conflict rule).
 *
 * Every tool here is a thin, validated wrapper around an existing
 * durable verb — none of them invent behavior. The one tool that does
 * more than forward is `correct-check-in` (T55.3): it reads the row the
 * verb is about to overwrite so the agent can narrate a Grace Token
 * refund the verb performs but does not report. That is reconstruction,
 * not new behavior, and core T27 moves it into the verb itself.
 * `createSobriTools(store)`
 * closes over one open {@link Store} and returns the full register
 * list; MODEL_ID / provider wiring and the Character prompt pack are
 * agent board T50/T51, not here.
 *
 * Deliberately **not** exposed as tools: Deadline/Reminder actions
 * (`tick`, `closeDayAtDeadline`) — those are scheduler-driven (core
 * T21), not conversational; an agent tool that lets the model manually
 * fire a Deadline would let narrative bypass the ledger's own timing,
 * which is exactly what spec/agent.md's conflict rule rules out.
 *
 * Also deliberately absent (T59, Phase 1 memory stub): any Profile /
 * Diary write, recall, or refactor tool. Phase 1 ships no Profile/Diary
 * tables at all (spec/memory.md, ADR 0003) — Phase 2 (agent T62/T63)
 * adds them here as new tools once the schema exists; there is nothing
 * to stub or no-op today because there is no verb yet to wrap.
 */
import { correctCheckIn } from "./latefix.ts";
import {
  createAskWithOptions,
  type AskOption,
} from "./askwithoptions.ts";
import {
  getCheckIn,
  joinAndRecordCheckIn,
  type CheckInIntent,
} from "./checkin.ts";
import { hasGraceToken } from "./grace.ts";
import {
  joinChecklist,
  leaveChecklist,
  removeFromChecklist,
} from "./checklist.ts";
import { daySummaryFacts } from "./daysummary.ts";
import { resolveCheckInDay } from "./checkinday.ts";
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
        "Correct a Check-in during the late-fix period (after the Day closed, until the chat's next Reminder). Refunds a spent Grace Token when correcting to sober. Returns { checkIn, graceTokenRefunded, hasGraceToken }: graceTokenRefunded is true only when this correction actually put a Grace Token back, hasGraceToken is whether the member holds one now.",
      inputSchema: z.object({
        chatId: z.string(),
        memberId: z.string(),
        dayKey: z.string(),
        intent: checkInIntentSchema,
      }),
      // T55.3 — the refund the verb performs is invisible in its return
      // value (`writeSober` clears `spentGraceToken` before reading the row
      // back), so the agent could only narrate «заморозку вернул» by
      // guessing. The two pre-reads below reconstruct it: the row the verb
      // is about to overwrite, and whether a token was already held —
      // `refundGraceToken` is cap-1, so a member who re-earned one gets
      // nothing "back" and must not be told otherwise.
      //
      // They are not inside the verb's transaction. Safe because nothing
      // awaits between them and the verb, and `bun:sqlite` is synchronous,
      // so no other writer can interleave — not because of the Session
      // mutex: `@sobri/telegram`'s button path calls `correctCheckIn`
      // directly, outside `SessionHub.runTurn`. Core T27 moves this into
      // the verb where it belongs.
      execute: async ({ chatId, memberId, dayKey, intent }) => {
        const previous = getCheckIn(store, chatId, memberId, dayKey);
        const heldTokenBefore = hasGraceToken(store, chatId, memberId);
        const checkIn = correctCheckIn(
          store,
          chatId,
          memberId,
          dayKey,
          intent as CheckInIntent,
        );
        return {
          checkIn,
          graceTokenRefunded:
            previous?.spentGraceToken === true &&
            !heldTokenBefore &&
            checkIn.status === "sober",
          hasGraceToken: hasGraceToken(store, chatId, memberId),
        };
      },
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
        "Resolve which Day this member's Check-in targets: explicit fixable day, else the open Day, else the previous Day if still fixable, else the current/upcoming Day. Returns { unclear: true } when the agent must ask one clarifying question instead of guessing, else { dayKey, accepts } where accepts says which verb the Day takes for this member: 'record' -> recordCheckIn, 'correct' -> correctCheckIn (late fix), 'none' -> nothing can be written for that Day.",
      inputSchema: z.object({
        chatId: z.string(),
        memberId: z.string(),
        explicitDay: z
          .string()
          .optional()
          .describe(
            "The Day the member named in speech, as a YYYY-MM-DD key in the chat's timezone. Omit when the member named no day.",
          ),
      }),
      execute: async ({ chatId, memberId, explicitDay }) =>
        resolveCheckInDay(store, chatId, memberId, explicitDay),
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
