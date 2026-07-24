/**
 * askWithOptions (core, no Grammy) — T22. See
 * .scratch/core/issues/13-askwithoptions-core.md, CONTEXT.md
 * (askWithOptions), spec/telegram-ux.md, spec/agent.md.
 *
 * Channel-agnostic closed choice. Telegram renders this as inline
 * keyboard buttons (telegram board T34) — nothing here knows about
 * Grammy or `parse_mode`. Caption length is limited to keep labels
 * short ("no essays on buttons", spec/telegram-ux.md); the limit is
 * locked at Telegram's own inline keyboard button text limit (T22.1)
 * so a future non-Telegram channel adapter only needs a *tighter*
 * check, never a looser one.
 */

/**
 * T22.1 — Telegram inline keyboard button `text` limit: 1–64
 * **characters** (distinct from `callback_data`'s 1–64 *bytes* — a
 * different field, a different unit). Locked as the caption max here.
 */
export const ASK_WITH_OPTIONS_CAPTION_MAX = 64;

/** Reminder default option ids (CONTEXT.md askWithOptions). */
export const REMINDER_SOBER_OPTION_ID = "sober";
export const REMINDER_SLIP_OPTION_ID = "slip";

export type AskOption = {
  readonly id: string;
  readonly label: string;
};

/** T22.3 — Reminder default labels, unless special chrome is truly needed (spec/agent.md). */
export const REMINDER_DEFAULT_OPTIONS: readonly AskOption[] = [
  { id: REMINDER_SOBER_OPTION_ID, label: "Красавчик" },
  { id: REMINDER_SLIP_OPTION_ID, label: "Оступился" },
];

/**
 * Construct only via {@link createAskWithOptions} — the type itself
 * does not enforce the caption-max check at runtime (TS types erase),
 * so building one via an object literal bypasses validation.
 */
export type AskWithOptionsRequest = {
  readonly options: readonly AskOption[];
  readonly allowSkip: boolean;
  readonly allowReject: boolean;
};

export type AskWithOptionsResult =
  | { readonly kind: "option"; readonly optionId: string }
  | { readonly kind: "skip" }
  | { readonly kind: "reject" };

/** Thrown by {@link createAskWithOptions} when a label exceeds {@link ASK_WITH_OPTIONS_CAPTION_MAX}. */
export class CaptionTooLongError extends Error {
  override readonly name = "CaptionTooLongError";

  constructor(
    readonly label: string,
    readonly max: number,
  ) {
    super(
      `askWithOptions label too long (${label.length} > ${max} chars): "${label}"`,
    );
  }
}

function requireValidLabel(label: string): void {
  if (label.length > ASK_WITH_OPTIONS_CAPTION_MAX) {
    throw new CaptionTooLongError(label, ASK_WITH_OPTIONS_CAPTION_MAX);
  }
}

/**
 * T22.2 — build a validated askWithOptions request. Throws {@link
 * CaptionTooLongError} for any option label over the caption max — no
 * silent truncation, ever (telegram board T34.2 defense-in-depth
 * repeats this check before render, but core is the source of truth).
 */
export function createAskWithOptions(
  options: readonly AskOption[],
  extras: { readonly allowSkip?: boolean; readonly allowReject?: boolean } = {},
): AskWithOptionsRequest {
  for (const option of options) {
    requireValidLabel(option.label);
  }
  return {
    options,
    allowSkip: extras.allowSkip ?? false,
    allowReject: extras.allowReject ?? false,
  };
}
