/**
 * `/settings` (admins) — T38, + Character field — T44. See
 * .scratch/telegram/issues/09-settings-admins.md,
 * .scratch/telegram/issues/15-character-settings-force-choose-admin-title.md,
 * spec/telegram-ux.md (`/settings`), spec/daily-rhythm.md.
 *
 * Business logic (view/parse/update) is pure and store-driven so it's
 * testable without Grammy; `wireSettingsCommand` is the thin Grammy
 * layer that resolves authorization ({@link resolveIsAuthorized},
 * authz.ts) and replies. The Character field only touches core's
 * `setCharacter` here — the admin custom title sync is Telegram I/O
 * (`ctx.api`, `ctx.me.id`), so it stays in `wireSettingsCommand`, using
 * `character.ts`'s `syncAdminTitle` (T44.3/T44.4).
 *
 * An authorized `/settings` with no args now opens `settingsmenu.ts`'s
 * button menu instead of this module's plain-text view — the text view
 * (`formatSettingsView`) and the `field value` update path stay exactly
 * as they were, both still reachable by typing. The shared field
 * catalog and value formatters live in `settingsmenu.ts` (imported back
 * here) so that module doesn't have to import this one.
 */
import {
  getOrCreateChat,
  updateSettings,
  setCharacter,
  InvalidSettingsError,
  InvalidCharacterError,
  CHARACTER_CATALOG,
  type ChatSettings,
  type ChatSettingsPatch,
  type CharacterId,
  type Store,
} from "@sobri/core";
import type { Bot } from "grammy";
import { ensureChat, toChatId } from "./identity.ts";
import { isGroupChat } from "./inbound.ts";
import { resolveIsAuthorized, type AdminApi } from "./authz.ts";
import { syncAdminTitle, type TitleSyncApi } from "./character.ts";
import {
  buildMainMenu,
  formatCharacter,
  formatClockTime,
  SETTINGS_FIELDS,
  UNAUTHORIZED_REPLY,
} from "./settingsmenu.ts";

const GROUP_ONLY_REPLY = "Настройки доступны только в группах.";

const FIELD_NAMES = new Set<string>(SETTINGS_FIELDS);

export type SettingsParseResult =
  | { readonly kind: "view" }
  | { readonly kind: "update"; readonly patch: ChatSettingsPatch }
  | { readonly kind: "character"; readonly characterId: string }
  | { readonly kind: "error"; readonly message: string };

/** T38.3/T44.1 — `/settings` with no args shows current values; `field value` updates one. */
export function parseSettingsUpdate(argsText: string): SettingsParseResult {
  const trimmed = argsText.trim();
  if (!trimmed) return { kind: "view" };

  const [rawField, ...rest] = trimmed.split(/\s+/);
  const field = rawField?.toLowerCase() ?? "";
  const value = rest.join(" ");

  if (!FIELD_NAMES.has(field)) {
    return {
      kind: "error",
      message: `Неизвестное поле "${rawField}". Доступно: reminder, deadline, tz, n, character.`,
    };
  }
  if (!value) {
    return {
      kind: "error",
      message: `Укажи значение: /settings ${field} <значение> (или "off" для reminder/deadline).`,
    };
  }

  switch (field) {
    case "reminder":
      return { kind: "update", patch: { reminderTime: value === "off" ? null : value } };
    case "deadline":
      return { kind: "update", patch: { deadlineTime: value === "off" ? null : value } };
    case "tz":
      return { kind: "update", patch: { timezone: value } };
    case "n":
      return { kind: "update", patch: { graceTokenN: Number(value) } };
    case "character":
      return { kind: "character", characterId: value.toLowerCase() };
    default:
      return { kind: "error", message: `Неизвестное поле "${rawField}".` };
  }
}

/** T38.3/T44.1 — current Reminder, Deadline, TZ, N (заморозка), Character in Russian. */
export function formatSettingsView(settings: ChatSettings): string {
  const lines = [
    "Настройки чата:",
    `Напоминание (Reminder): ${formatClockTime(settings.reminderTime)}`,
    `Дедлайн (Deadline): ${formatClockTime(settings.deadlineTime)}`,
    `Часовой пояс (TZ): ${settings.timezone}`,
    `N для заморозки: ${settings.graceTokenN}`,
    `Персонаж (Character): ${formatCharacter(settings.character)}`,
    "",
    "Изменить: /settings reminder HH:MM | /settings deadline HH:MM | /settings tz Area/City | /settings n 3",
    `/settings character <${CHARACTER_CATALOG.join("|")}>`,
  ];
  if (settings.character === "unset") {
    lines.push("", "Персонаж ещё не выбран — выбери одного из каталога выше.");
  }
  return lines.join("\n");
}

export type SettingsCommandResult = {
  readonly reply: string;
  /** Set only on a successful, real (non-"unset") Character change — wireSettingsCommand syncs the admin title for it. */
  readonly characterChanged?: CharacterId;
};

/** T38.3/T38.4/T44.1 — pure command handler: unauthorized reject, view, or update + confirm. */
export function handleSettingsCommand(
  store: Store,
  params: {
    readonly telegramChatId: number;
    readonly isAuthorized: boolean;
    readonly argsText: string;
  },
): SettingsCommandResult {
  if (!params.isAuthorized) {
    return { reply: UNAUTHORIZED_REPLY };
  }

  const coreChatId = toChatId(params.telegramChatId);
  const parsed = parseSettingsUpdate(params.argsText);

  if (parsed.kind === "view") {
    const settings = ensureChat(store, params.telegramChatId);
    return { reply: formatSettingsView(settings) };
  }
  if (parsed.kind === "error") {
    return { reply: parsed.message };
  }

  getOrCreateChat(store, coreChatId);
  try {
    if (parsed.kind === "character") {
      setCharacter(store, coreChatId, parsed.characterId);
      const updated = ensureChat(store, params.telegramChatId);
      return {
        reply: `Готово.\n\n${formatSettingsView(updated)}`,
        characterChanged:
          parsed.characterId === "unset"
            ? undefined
            : (parsed.characterId as CharacterId),
      };
    }
    const updated = updateSettings(store, coreChatId, parsed.patch);
    return { reply: `Готово.\n\n${formatSettingsView(updated)}` };
  } catch (err) {
    if (err instanceof InvalidSettingsError || err instanceof InvalidCharacterError) {
      return { reply: `Не получилось: ${err.message}` };
    }
    throw err;
  }
}

export type SettingsDeps = {
  readonly store: Store;
  readonly envAdminIds: ReadonlySet<number>;
};

export function wireSettingsCommand(bot: Bot, deps: SettingsDeps): void {
  bot.command("settings", async (ctx) => {
    const chat = ctx.chat;
    if (!isGroupChat(chat)) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }

    const userId = ctx.from?.id;
    const isAuthorized = await resolveIsAuthorized(
      ctx.api as AdminApi,
      chat.id,
      userId,
      deps.envAdminIds,
    );

    // A plain "/settings" (no args) from an authorized admin opens the
    // button menu instead of the text view — `userId` is defined here
    // because `isAuthorized` can only be true when `resolveIsAuthorized`
    // saw a real caller id. `field value` text updates keep going
    // through `handleSettingsCommand` unchanged (T38's text path stays
    // fully functional).
    if (isAuthorized && userId !== undefined && parseSettingsUpdate(ctx.match).kind === "view") {
      const { text, keyboard } = buildMainMenu(ensureChat(deps.store, chat.id), userId);
      await ctx.reply(text, { reply_markup: keyboard });
      return;
    }

    const result = handleSettingsCommand(deps.store, {
      telegramChatId: chat.id,
      isAuthorized,
      argsText: ctx.match,
    });
    await ctx.reply(result.reply);

    if (result.characterChanged) {
      // T44.3/T44.4 — best-effort; a failure here never touches the
      // already-saved Character, just warns once.
      const sync = await syncAdminTitle(
        ctx.api as TitleSyncApi,
        chat.id,
        ctx.me.id,
        result.characterChanged,
      );
      if (!sync.ok) {
        await ctx.reply(
          `Персонаж сохранён, но не получилось обновить титул в чате (нужны права администратора у бота). Попробую снова, когда права появятся.`,
        );
      }
    }
  });
}
