/**
 * Inbound event -> Session hub (T32). See
 * .scratch/telegram/issues/03-inbound-event-session-hub.md,
 * spec/session.md, ADR 0004.
 *
 * Group `message` and `callback_query` updates both enter the same
 * per-chat Session path: ensure the core chat exists (T31), then
 * `getOrStart` + `runTurn` so overlapping events for one chat never
 * interleave. The turn body itself is a stub (structured log) — real
 * dialogue handling lands on later themes (button Check-in T36,
 * free-text handoff T37); this theme only owns getting events onto the
 * Session mutex correctly.
 *
 * T32.3 (documented choice): non-group chats (private / channel) are
 * **dropped silently** for Phase 1 — no reply, no core chat created.
 * Telegram UX is group-only by product design (spec/telegram-ux.md),
 * and a reply-once-per-chat requires extra state for no Phase 1
 * benefit; dropping keeps the adapter stateless here.
 *
 * T34.3 — a `callback_query` with an askWithOptions `callback_data`
 * payload gets decoded (T34) and carried on the event as
 * `askWithOptions`; the turn stub only logs it — no ledger verb is
 * invoked here (button Check-in wiring is T36).
 */
import type { Bot } from "grammy";
import {
  SessionHub,
  touchMemberTelegramIdentity,
  type Store,
  type AskWithOptionsResult,
} from "@sobri/core";
import { ensureChat, toChatId, toMemberId } from "./identity.ts";
import { decodeAskWithOptionsCallback } from "./askwithoptions.ts";

/** Shared with settings.ts (T38) / checklist.ts (T39) / help.ts (T43) — Phase 1 is group-only everywhere. */
export const GROUP_CHAT_TYPES = new Set(["group", "supergroup"]);

/** Shared generic reject text for the non-`/settings` group-only gates (checklist.ts, help.ts) — settings.ts keeps its own, more specific wording. */
export const GROUP_ONLY_REPLY = "Это работает только в группах.";

/** Shared guard predicate — settings.ts/checklist.ts reply on `false`, this module drops silently (T32.3). */
export function isGroupChat<T extends { readonly type: string }>(
  chat: T | undefined,
): chat is T {
  return chat !== undefined && GROUP_CHAT_TYPES.has(chat.type);
}

export type NormalizedInboundEvent = {
  readonly kind: "message" | "callback_query";
  readonly chat: { readonly id: number; readonly type: string } | undefined;
  readonly userId: number | undefined;
  /**
   * T74 — Telegram `first_name` when present. Captured into the Member
   * Profile identity strip; never overwrites a self-stated address form.
   */
  readonly firstName?: string;
  /** T74 — Telegram `@username` without the `@`, when the user has one. */
  readonly username?: string;
  readonly text: string | null;
  readonly askWithOptions?: AskWithOptionsResult;
  /**
   * T79 — Telegram message_id of the message the callback was attached to.
   * Used to gate Check-in taps to the registered Reminder message only.
   */
  readonly messageId?: number;
};

export type InboundTurnHook = (
  event: NormalizedInboundEvent,
) => void | Promise<void>;

export type InboundDeps = {
  readonly store: Store;
  readonly sessionHub: SessionHub;
  /** Turn body run under the chat's mutex; defaults to a structured log stub. */
  readonly onTurn?: InboundTurnHook;
};

/** Exported for reuse by turn.ts (T36/T37) — the fallback for events the real turn handler doesn't special-case. */
export function logTurn(event: NormalizedInboundEvent): void {
  console.log(
    JSON.stringify({
      event: `telegram.${event.kind}`,
      chatId: event.chat?.id ?? null,
      userId: event.userId ?? null,
      text: event.text,
      askWithOptions: event.askWithOptions ?? null,
    }),
  );
}

/** T32.1/T32.2/T32.3 — normalized event -> Session mutex, or dropped if non-group. */
export async function handleInboundEvent(
  deps: InboundDeps,
  event: NormalizedInboundEvent,
): Promise<void> {
  const chat = event.chat;
  if (!isGroupChat(chat)) {
    return;
  }

  ensureChat(deps.store, chat.id);
  const coreChatId = toChatId(chat.id);
  // T74.1 — keep the Telegram display name fresh on every update. Runs
  // before the turn so the identity strip is available if the turn reads
  // it; never overwrites a self-stated address form (core verb).
  if (event.userId !== undefined && event.firstName !== undefined) {
    await touchMemberTelegramIdentity(
      deps.store,
      coreChatId,
      toMemberId(event.userId),
      {
        displayName: event.firstName,
        username: event.username ?? null,
      },
    );
  }
  deps.sessionHub.getOrStart(coreChatId);
  await deps.sessionHub.runTurn(coreChatId, () => (deps.onTurn ?? logTurn)(event));
}

/** T74 — Telegram User fields the identity strip cares about. */
function telegramIdentityFields(
  from: { first_name?: string; username?: string } | undefined,
): Pick<NormalizedInboundEvent, "firstName" | "username"> {
  return {
    ...(from?.first_name !== undefined ? { firstName: from.first_name } : {}),
    ...(from?.username !== undefined ? { username: from.username } : {}),
  };
}

export function wireInboundHandlers(bot: Bot, deps: InboundDeps): void {
  bot.on("message", (ctx) =>
    handleInboundEvent(deps, {
      kind: "message",
      chat: ctx.chat ? { id: ctx.chat.id, type: ctx.chat.type } : undefined,
      userId: ctx.from?.id,
      ...telegramIdentityFields(ctx.from),
      text: ctx.message.text ?? null,
    }),
  );

  bot.on("callback_query", async (ctx) => {
    // Best-effort ack so Telegram clears the tap spinner; a failed ack
    // must not block the Session turn below.
    await ctx.answerCallbackQuery().catch(() => {});

    const data = ctx.callbackQuery.data;
    const message = ctx.callbackQuery.message;
    await handleInboundEvent(deps, {
      kind: "callback_query",
      chat: ctx.chat ? { id: ctx.chat.id, type: ctx.chat.type } : undefined,
      userId: ctx.from?.id,
      ...telegramIdentityFields(ctx.from),
      text: data ?? null,
      askWithOptions: data ? decodeAskWithOptionsCallback(data) : undefined,
      // T79 — carry the host message id so the button Check-in branch can
      // require a registered Reminder (ReminderMessageRegistry), not just a
      // colliding option id an agent-built askWithOptions might reuse.
      ...(message !== undefined ? { messageId: message.message_id } : {}),
    });
  });
}
