/**
 * `/settings` button menu — a UI layer over settings.ts's existing
 * text-command path (`/settings field value` keeps working unchanged;
 * this menu is an additional, friendlier way to reach the same writes).
 * See spec/telegram-ux.md (`/settings`).
 *
 * ## No ephemeral/private message type
 * The Telegram Bot API has no "visible only to the invoker" message —
 * https://core.telegram.org/bots/features doesn't offer that primitive
 * for group chats; the closest analogue is a private DM, which needs
 * the admin to have started one with the bot first. Chosen instead
 * (product decision): the menu posts as a normal group message, but the
 * invoking admin's Telegram user id travels inside every button's
 * `callback_data`. A tap from anyone else is rejected with a private
 * `answerCallbackQuery` alert — visible only to the tapper, acts on
 * nothing. That is the actual privacy primitive Telegram gives a bot:
 * a per-tap popup, not a per-message one.
 *
 * ## Presets, not free text
 * Reminder/Deadline/N/TZ take unbounded values, so a closed set of
 * buttons can't cover all of them — each gets a short preset list
 * (picked by array index, so `callback_data` never has to embed a
 * colon-bearing value like "20:00" or "Europe/Moscow"); the text
 * command remains the escape hatch for anything not on the list.
 * Character is already a closed 4-face catalog (core T25), so its
 * submenu is exhaustive — no text fallback needed there.
 */
import { InlineKeyboard, type Bot } from "grammy";
import {
  CHARACTER_CATALOG,
  getOrCreateChat,
  setCharacter,
  updateSettings,
  InvalidCharacterError,
  InvalidSettingsError,
  type ChatSettings,
  type ChatSettingsPatch,
  type CharacterId,
  type Store,
} from "@sobri/core";
import { CHARACTER_CODE_NAMES, syncAdminTitle, type TitleSyncApi } from "./character.ts";
import { resolveIsAuthorized, type AdminApi } from "./authz.ts";
import { ensureChat, toChatId } from "./identity.ts";
import { editMessageText, sendMessage, type OutboundSender } from "./outbound.ts";

/** Shared with settings.ts's text-command path — the button menu's field submenus map 1:1 onto these. */
export const SETTINGS_FIELDS = ["reminder", "deadline", "tz", "n", "character"] as const;
export type SettingsField = (typeof SETTINGS_FIELDS)[number];

/** Shared with settings.ts — same admin gate, same wording, reused for the callback-query alert. */
export const UNAUTHORIZED_REPLY =
  "Эта команда доступна только администраторам чата.";

/** Shared with settings.ts's plain-text view. */
export function formatClockTime(time: string | null): string {
  return time ?? "не задано";
}

export function formatCharacter(character: string): string {
  if (character === "unset") return "не выбран";
  return CHARACTER_CODE_NAMES[character as CharacterId] ?? character;
}

const CALLBACK_PREFIX = "settings";
const FIELD_SET = new Set<string>(SETTINGS_FIELDS);

/** `null` means "off" — reused for both Reminder and Deadline submenus. */
export const TIME_PRESETS: readonly (string | null)[] = [
  "08:00",
  "12:00",
  "20:00",
  "22:00",
  "23:00",
  null,
];

export const GRACE_TOKEN_PRESETS: readonly number[] = [1, 2, 3, 5];

export const TZ_PRESETS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "Europe/Moscow", label: "Москва" },
  { id: "Europe/Kyiv", label: "Киев" },
  { id: "Europe/Minsk", label: "Минск" },
  { id: "Asia/Almaty", label: "Алматы" },
  { id: "Europe/Warsaw", label: "Варшава" },
];

export type SettingsMenuAction =
  | { readonly kind: "menu" }
  | { readonly kind: "field"; readonly field: SettingsField }
  | { readonly kind: "set"; readonly field: SettingsField; readonly index: number }
  | { readonly kind: "close" };

export type SettingsMenuCallback = {
  readonly invokerId: number;
  readonly action: SettingsMenuAction;
};

function encode(invokerId: number, action: SettingsMenuAction): string {
  switch (action.kind) {
    case "menu":
      return `${CALLBACK_PREFIX}:${invokerId}:menu`;
    case "close":
      return `${CALLBACK_PREFIX}:${invokerId}:close`;
    case "field":
      return `${CALLBACK_PREFIX}:${invokerId}:field:${action.field}`;
    case "set":
      return `${CALLBACK_PREFIX}:${invokerId}:set:${action.field}:${action.index}`;
  }
}

/** Decodes a `settings:...` `callback_data`; `undefined` for anything malformed or not ours. */
export function decodeSettingsMenuCallback(
  data: string,
): SettingsMenuCallback | undefined {
  const parts = data.split(":");
  if (parts[0] !== CALLBACK_PREFIX) return undefined;

  const invokerId = Number(parts[1]);
  if (!Number.isInteger(invokerId)) return undefined;

  const kind = parts[2];
  if (kind === "menu" && parts.length === 3) {
    return { invokerId, action: { kind: "menu" } };
  }
  if (kind === "close" && parts.length === 3) {
    return { invokerId, action: { kind: "close" } };
  }
  if (kind === "field" && parts.length === 4) {
    const field = parts[3];
    if (field !== undefined && FIELD_SET.has(field)) {
      return { invokerId, action: { kind: "field", field: field as SettingsField } };
    }
  }
  if (kind === "set" && parts.length === 5) {
    const field = parts[3];
    const index = Number(parts[4]);
    if (field !== undefined && FIELD_SET.has(field) && Number.isInteger(index) && index >= 0) {
      return {
        invokerId,
        action: { kind: "set", field: field as SettingsField, index },
      };
    }
  }
  return undefined;
}

/** T38's field names + the Character catalog, for the main menu's button row order. */
const FIELD_LABELS: Record<SettingsField, string> = {
  reminder: "Напоминание",
  deadline: "Дедлайн",
  tz: "Часовой пояс",
  n: "N для заморозки",
  character: "Персонаж",
};

function fieldValueLabel(field: SettingsField, settings: ChatSettings): string {
  switch (field) {
    case "reminder":
      return formatClockTime(settings.reminderTime);
    case "deadline":
      return formatClockTime(settings.deadlineTime);
    case "tz":
      return settings.timezone;
    case "n":
      return String(settings.graceTokenN);
    case "character":
      return formatCharacter(settings.character);
  }
}

export type SettingsMenuView = {
  readonly text: string;
  readonly keyboard: InlineKeyboard;
};

/** The top-level menu: current values, one button per field, then Закрыть. */
export function buildMainMenu(
  settings: ChatSettings,
  invokerId: number,
): SettingsMenuView {
  const text = [
    "Настройки чата:",
    ...Object.entries(FIELD_LABELS).map(
      ([field, label]) => `${label}: ${fieldValueLabel(field as SettingsField, settings)}`,
    ),
    "",
    "Нажми на поле, чтобы изменить.",
  ].join("\n");

  const keyboard = new InlineKeyboard();
  for (const field of Object.keys(FIELD_LABELS) as SettingsField[]) {
    keyboard
      .text(
        `${FIELD_LABELS[field]}: ${fieldValueLabel(field, settings)}`,
        encode(invokerId, { kind: "field", field }),
      )
      .row();
  }
  keyboard.text("Закрыть", encode(invokerId, { kind: "close" }));
  return { text, keyboard };
}

function presetLabel(value: string | null): string {
  return value === null ? "Выключить" : value;
}

/** Lays out preset buttons two per row, then a trailing Назад row. */
function presetKeyboard<T>(
  presets: readonly T[],
  label: (preset: T) => string,
  field: SettingsField,
  invokerId: number,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  presets.forEach((preset, index) => {
    if (index > 0 && index % 2 === 0) keyboard.row();
    keyboard.text(label(preset), encode(invokerId, { kind: "set", field, index }));
  });
  keyboard.row().text("Назад", encode(invokerId, { kind: "menu" }));
  return keyboard;
}

/** One field's submenu: presets (or the full Character catalog) + Назад. Text fallback mentioned where the preset list isn't exhaustive. */
export function buildFieldMenu(
  field: SettingsField,
  settings: ChatSettings,
  invokerId: number,
): SettingsMenuView {
  switch (field) {
    case "reminder":
    case "deadline": {
      const title = FIELD_LABELS[field];
      const cmd = `/settings ${field} HH:MM`;
      const text = [
        `${title} сейчас: ${fieldValueLabel(field, settings)}`,
        "",
        `Выбери время или используй «${cmd}» для другого значения.`,
      ].join("\n");
      return {
        text,
        keyboard: presetKeyboard(TIME_PRESETS, presetLabel, field, invokerId),
      };
    }
    case "n": {
      const text = [
        `N для заморозки сейчас: ${settings.graceTokenN}`,
        "",
        "Столько подряд трезвых Дней нужно для новой заморозки.",
      ].join("\n");
      return {
        text,
        keyboard: presetKeyboard(GRACE_TOKEN_PRESETS, String, field, invokerId),
      };
    }
    case "tz": {
      const text = [
        `Часовой пояс сейчас: ${settings.timezone}`,
        "",
        'Выбери город или используй «/settings tz Area/City» для другого пояса.',
      ].join("\n");
      return {
        text,
        keyboard: presetKeyboard(TZ_PRESETS, (p) => p.label, field, invokerId),
      };
    }
    case "character": {
      const text = [
        `Персонаж сейчас: ${formatCharacter(settings.character)}`,
        "",
        "Выбери лицо Собри для этого чата.",
      ].join("\n");
      return {
        text,
        keyboard: presetKeyboard(
          CHARACTER_CATALOG,
          (id) => CHARACTER_CODE_NAMES[id],
          field,
          invokerId,
        ),
      };
    }
  }
}

/** Resolved from a `{ field, index }` set action — no store access, so it's independently testable. */
export type ResolvedSettingsMenuSet =
  | { readonly kind: "settings"; readonly patch: ChatSettingsPatch }
  | { readonly kind: "character"; readonly characterId: CharacterId }
  | { readonly kind: "invalid" };

export function resolveSettingsMenuSet(
  field: SettingsField,
  index: number,
): ResolvedSettingsMenuSet {
  switch (field) {
    case "reminder": {
      if (index >= TIME_PRESETS.length) return { kind: "invalid" };
      return { kind: "settings", patch: { reminderTime: TIME_PRESETS[index] ?? null } };
    }
    case "deadline": {
      if (index >= TIME_PRESETS.length) return { kind: "invalid" };
      return { kind: "settings", patch: { deadlineTime: TIME_PRESETS[index] ?? null } };
    }
    case "n": {
      const value = GRACE_TOKEN_PRESETS[index];
      if (value === undefined) return { kind: "invalid" };
      return { kind: "settings", patch: { graceTokenN: value } };
    }
    case "tz": {
      const preset = TZ_PRESETS[index];
      if (preset === undefined) return { kind: "invalid" };
      return { kind: "settings", patch: { timezone: preset.id } };
    }
    case "character": {
      const characterId = CHARACTER_CATALOG[index];
      if (characterId === undefined) return { kind: "invalid" };
      return { kind: "character", characterId };
    }
  }
}

export type SettingsMenuSetOutcome =
  | { readonly kind: "invalid" }
  | { readonly kind: "rejected"; readonly message: string }
  | {
      readonly kind: "updated";
      readonly settings: ChatSettings;
      readonly characterChanged?: CharacterId;
    };

/** Applies a `set` action's write through the same core verbs settings.ts's text-command path uses. */
export function applySettingsMenuSet(
  store: Store,
  coreChatId: string,
  field: SettingsField,
  index: number,
): SettingsMenuSetOutcome {
  const resolved = resolveSettingsMenuSet(field, index);
  if (resolved.kind === "invalid") return { kind: "invalid" };

  getOrCreateChat(store, coreChatId);
  try {
    if (resolved.kind === "character") {
      setCharacter(store, coreChatId, resolved.characterId);
      return {
        kind: "updated",
        settings: getOrCreateChat(store, coreChatId),
        characterChanged: resolved.characterId,
      };
    }
    const settings = updateSettings(store, coreChatId, resolved.patch);
    return { kind: "updated", settings };
  } catch (err) {
    if (err instanceof InvalidSettingsError || err instanceof InvalidCharacterError) {
      return { kind: "rejected", message: err.message };
    }
    throw err;
  }
}

const NOT_YOURS_ALERT =
  "Эта менюшка не для тебя — открой свою через /settings.";
const MENU_CLOSED_TEXT = "Настройки закрыты. /settings — открыть снова.";
const CLEAR_KEYBOARD = { reply_markup: { inline_keyboard: [] } };

export type SettingsMenuDeps = {
  readonly store: Store;
  readonly envAdminIds: ReadonlySet<number>;
};

/**
 * Registered before `wireInboundHandlers`' unconditional
 * `bot.on("callback_query", ...)` catch-all (main.ts, same ordering
 * rule as the command handlers) — `bot.callbackQuery`'s regex filter
 * passes non-matching updates to `next()` automatically, but only if
 * nothing upstream already consumed them.
 */
export function wireSettingsMenu(bot: Bot, deps: SettingsMenuDeps): void {
  bot.callbackQuery(/^settings:/, async (ctx) => {
    const data = ctx.callbackQuery.data;
    const decoded = data ? decodeSettingsMenuCallback(data) : undefined;
    const chat = ctx.chat;
    const message = ctx.callbackQuery.message;
    if (!decoded || !chat || !message) {
      await ctx.answerCallbackQuery().catch(() => {});
      return;
    }

    if (ctx.from.id !== decoded.invokerId) {
      await ctx
        .answerCallbackQuery({ text: NOT_YOURS_ALERT, show_alert: true })
        .catch(() => {});
      return;
    }

    const isAuthorized = await resolveIsAuthorized(
      ctx.api as AdminApi,
      chat.id,
      ctx.from.id,
      deps.envAdminIds,
    );
    if (!isAuthorized) {
      await ctx
        .answerCallbackQuery({ text: UNAUTHORIZED_REPLY, show_alert: true })
        .catch(() => {});
      return;
    }

    await ctx.answerCallbackQuery().catch(() => {});
    const { invokerId, action } = decoded;
    const sender = ctx.api as OutboundSender;

    if (action.kind === "close") {
      await editMessageText(sender, chat.id, message.message_id, MENU_CLOSED_TEXT, CLEAR_KEYBOARD);
      return;
    }
    if (action.kind === "menu") {
      const { text, keyboard } = buildMainMenu(ensureChat(deps.store, chat.id), invokerId);
      await editMessageText(sender, chat.id, message.message_id, text, { reply_markup: keyboard });
      return;
    }
    if (action.kind === "field") {
      const { text, keyboard } = buildFieldMenu(action.field, ensureChat(deps.store, chat.id), invokerId);
      await editMessageText(sender, chat.id, message.message_id, text, { reply_markup: keyboard });
      return;
    }

    // action.kind === "set"
    const outcome = applySettingsMenuSet(
      deps.store,
      toChatId(chat.id),
      action.field,
      action.index,
    );
    if (outcome.kind === "invalid") {
      const { text, keyboard } = buildFieldMenu(action.field, ensureChat(deps.store, chat.id), invokerId);
      await editMessageText(sender, chat.id, message.message_id, text, { reply_markup: keyboard });
      return;
    }
    if (outcome.kind === "rejected") {
      await editMessageText(sender, chat.id, message.message_id, `Не получилось: ${outcome.message}`, CLEAR_KEYBOARD);
      return;
    }

    const { text, keyboard } = buildMainMenu(outcome.settings, invokerId);
    await editMessageText(sender, chat.id, message.message_id, text, { reply_markup: keyboard });

    if (outcome.characterChanged) {
      // T44.3/T44.4's same best-effort sync, from the button path.
      const sync = await syncAdminTitle(
        ctx.api as TitleSyncApi,
        chat.id,
        ctx.me.id,
        outcome.characterChanged,
      );
      if (!sync.ok) {
        await sendMessage(
          sender,
          chat.id,
          "Персонаж сохранён, но не получилось обновить титул в чате (нужны права администратора у бота). Попробую снова, когда права появятся.",
        );
      }
    }
  });
}
