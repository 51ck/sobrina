/**
 * askWithOptions -> inline keyboard (T34). See
 * .scratch/telegram/issues/05-askwithoptions-inline-keyboard.md,
 * core `askwithoptions.ts` (T22).
 *
 * Telegram-only concerns: turn a validated core `AskWithOptionsRequest`
 * into an `InlineKeyboard`, and decode a button tap's `callback_data`
 * back into a core `AskWithOptionsResult` — no ledger verb calls here
 * (button Check-in wiring is T36). Caption max and option semantics
 * stay owned by core; this module re-checks the caption max
 * defensively (T34.2) since `AskWithOptionsRequest`'s type doesn't
 * carry runtime proof it was built through `createAskWithOptions` —
 * over-long labels are **rejected**, never silently truncated.
 *
 * T34.4 (documented choice): Telegram has no native per-button
 * disable, so "expiring" a keyboard after an answer means editing the
 * message's `reply_markup` to an empty inline keyboard via {@link
 * clearInlineKeyboard} — the message text/history stays, the buttons
 * just disappear.
 */
import { InlineKeyboard } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import {
  ASK_WITH_OPTIONS_CAPTION_MAX,
  CaptionTooLongError,
  type AskWithOptionsRequest,
  type AskWithOptionsResult,
} from "@sobri/core";

export type InlineKeyboardRow = InlineKeyboardButton[];

const OPTION_PREFIX = "askopt:";
const SKIP_DATA = "askopt:__skip__";
const REJECT_DATA = "askopt:__reject__";

/** Telegram `callback_data` limit: 1-64 **bytes** (distinct from the button-text char limit). */
const CALLBACK_DATA_MAX_BYTES = 64;

export class CallbackDataTooLongError extends Error {
  override readonly name = "CallbackDataTooLongError";

  constructor(
    readonly data: string,
    readonly maxBytes: number,
  ) {
    super(
      `callback_data too long (${new TextEncoder().encode(data).length} > ${maxBytes} bytes): "${data}"`,
    );
  }
}

function optionCallbackData(optionId: string): string {
  const data = `${OPTION_PREFIX}${optionId}`;
  const bytes = new TextEncoder().encode(data).length;
  if (bytes > CALLBACK_DATA_MAX_BYTES) {
    throw new CallbackDataTooLongError(data, CALLBACK_DATA_MAX_BYTES);
  }
  return data;
}

/** T34.1/T34.2 — build the inline keyboard; defense-in-depth re-check of the caption max. */
export function toInlineKeyboard(
  request: AskWithOptionsRequest,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  let firstRow = true;
  const addRow = (label: string, data: string): void => {
    if (!firstRow) keyboard.row();
    keyboard.text(label, data);
    firstRow = false;
  };

  for (const option of request.options) {
    if (option.label.length > ASK_WITH_OPTIONS_CAPTION_MAX) {
      throw new CaptionTooLongError(option.label, ASK_WITH_OPTIONS_CAPTION_MAX);
    }
    addRow(option.label, optionCallbackData(option.id));
  }
  if (request.allowSkip) {
    addRow("Пропустить", SKIP_DATA);
  }
  if (request.allowReject) {
    addRow("Отмена", REJECT_DATA);
  }
  return keyboard;
}

/** T34.3 — decode a button tap's `callback_data`; `undefined` if it isn't an askWithOptions payload. */
export function decodeAskWithOptionsCallback(
  data: string,
): AskWithOptionsResult | undefined {
  if (data === SKIP_DATA) return { kind: "skip" };
  if (data === REJECT_DATA) return { kind: "reject" };
  if (data.startsWith(OPTION_PREFIX)) {
    return { kind: "option", optionId: data.slice(OPTION_PREFIX.length) };
  }
  return undefined;
}

export type KeyboardSender = {
  editMessageReplyMarkup(
    chatId: number | string,
    messageId: number,
    other?: Record<string, unknown>,
  ): Promise<unknown>;
};

/** T34.4 — remove the inline keyboard after an answer (edit `reply_markup` to empty). */
export async function clearInlineKeyboard(
  sender: KeyboardSender,
  chatId: number | string,
  messageId: number,
): Promise<void> {
  await sender.editMessageReplyMarkup(chatId, messageId, {
    reply_markup: { inline_keyboard: [] },
  });
}
