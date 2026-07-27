/**
 * Outbound send path (T33). See .scratch/telegram/issues/04-outbound-send-path.md,
 * spec/telegram-ux.md (Hygiene — readable Russian outbound).
 *
 * ## Parse mode (T33.1, locked)
 * Phase 1 outbound is **HTML** parse mode. Callers pass plain business
 * text (Russian, no markup); {@link sendMessage} / {@link editMessageText}
 * escape `& < >` before sending so a member's name or Check-in text can
 * never be interpreted as HTML — this theme has no rich chrome to author
 * (buttons land on T34, Reminder chrome on T35/T42), so there is nothing
 * that needs raw markup through this path yet.
 *
 * ## Fallback (T33.3)
 * A send/edit that throws (bad parse, transient API error) retries
 * **once** as plain, unescaped text with no `parse_mode` — never crashes
 * the caller. A second failure propagates.
 */
import type { TurnResult } from "@sobri/core";
import { toInlineKeyboard } from "./askwithoptions.ts";

export const TELEGRAM_PARSE_MODE = "HTML" as const;

/**
 * Minimal shape this module needs from a Grammy `Api` (or `bot.api`) —
 * kept narrow so tests can pass a fake instead of a real Grammy client.
 * A real `Api` satisfies this structurally.
 */
export type OutboundSender = {
  sendMessage(
    chatId: number | string,
    text: string,
    other?: Record<string, unknown>,
  ): Promise<{ message_id: number }>;
  editMessageText(
    chatId: number | string,
    messageId: number,
    text: string,
    other?: Record<string, unknown>,
  ): Promise<unknown>;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Shared escape-then-send / plain-fallback-once shape for both verbs below. */
async function sendWithFallback<T>(
  attempt: (text: string, other: Record<string, unknown> | undefined) => Promise<T>,
  text: string,
  extras: Record<string, unknown> | undefined,
): Promise<T> {
  try {
    return await attempt(escapeHtml(text), { ...extras, parse_mode: TELEGRAM_PARSE_MODE });
  } catch {
    return attempt(text, extras);
  }
}

/** T33.2 — send with locked parse mode + escaping; T33.3 — plain-text retry once on failure. */
export function sendMessage(
  sender: OutboundSender,
  chatId: number | string,
  text: string,
  extras?: Record<string, unknown>,
): Promise<{ message_id: number }> {
  return sendWithFallback(
    (t, other) => sender.sendMessage(chatId, t, other),
    text,
    extras,
  );
}

/** T33.4 — edit-in-place helper (used by Reminder chrome, T42), same escaping + fallback. */
export function editMessageText(
  sender: OutboundSender,
  chatId: number | string,
  messageId: number,
  text: string,
  extras?: Record<string, unknown>,
): Promise<unknown> {
  return sendWithFallback(
    (t, other) => sender.editMessageText(chatId, messageId, t, other),
    text,
    extras,
  );
}

/**
 * T72 — post a core `TurnResult` (text + optional closed choice). See
 * .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
 *
 * A blank or whitespace-only `turn.text` posts **nothing** and returns
 * `null`: that is how a turn says "stay out of this one". In a group,
 * `wireInboundHandlers` runs a turn on *every* message, and answering
 * all of them would be both wrong (Sobri is a peer in the chat, not a
 * bot that talks over it) and expensive (one model call per line of
 * unrelated conversation). Silence must therefore be representable, and
 * empty text is that signal.
 */
export async function postTurnResult(
  sender: OutboundSender,
  telegramChatId: number,
  turn: TurnResult,
): Promise<{ message_id: number } | null> {
  if (turn.text.trim() === "") {
    return null;
  }
  const keyboard =
    turn.askWithOptions === undefined
      ? undefined
      : toInlineKeyboard(turn.askWithOptions);

  return sendMessage(sender, telegramChatId, turn.text, {
    reply_markup: keyboard,
  });
}
