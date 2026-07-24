/**
 * `/settings` (admins) — T38. See
 * .scratch/telegram/issues/09-settings-admins.md, spec/telegram-ux.md
 * (`/settings`), spec/daily-rhythm.md.
 *
 * Business logic (view/parse/update) is pure and store-driven so it's
 * testable without Grammy; `wireSettingsCommand` is the thin Grammy
 * layer that resolves authorization ({@link resolveIsAuthorized},
 * authz.ts) and replies. Character is **out of scope here** (T44).
 */
import {
  getOrCreateChat,
  updateSettings,
  InvalidSettingsError,
  type ChatSettings,
  type ChatSettingsPatch,
  type Store,
} from "@sobri/core";
import type { Bot } from "grammy";
import { ensureChat, toChatId } from "./identity.ts";
import { GROUP_CHAT_TYPES } from "./inbound.ts";
import { resolveIsAuthorized, type AdminApi } from "./authz.ts";

const UNAUTHORIZED_REPLY =
  "Эта команда доступна только администраторам чата.";
const GROUP_ONLY_REPLY = "Настройки доступны только в группах.";

const FIELD_NAMES = new Set(["reminder", "deadline", "tz", "n"]);

export type SettingsParseResult =
  | { readonly kind: "view" }
  | { readonly kind: "update"; readonly patch: ChatSettingsPatch }
  | { readonly kind: "error"; readonly message: string };

/** T38.3 — `/settings` with no args shows current values; `field value` updates one. */
export function parseSettingsUpdate(argsText: string): SettingsParseResult {
  const trimmed = argsText.trim();
  if (!trimmed) return { kind: "view" };

  const [rawField, ...rest] = trimmed.split(/\s+/);
  const field = rawField?.toLowerCase() ?? "";
  const value = rest.join(" ");

  if (!FIELD_NAMES.has(field)) {
    return {
      kind: "error",
      message: `Неизвестное поле "${rawField}". Доступно: reminder, deadline, tz, n.`,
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
    default:
      return { kind: "error", message: `Неизвестное поле "${rawField}".` };
  }
}

function formatClockTime(time: string | null): string {
  return time ?? "не задано";
}

/** T38.3 — current Reminder, Deadline, TZ, N (заморозка) in Russian. */
export function formatSettingsView(settings: ChatSettings): string {
  return [
    "Настройки чата:",
    `Напоминание (Reminder): ${formatClockTime(settings.reminderTime)}`,
    `Дедлайн (Deadline): ${formatClockTime(settings.deadlineTime)}`,
    `Часовой пояс (TZ): ${settings.timezone}`,
    `N для заморозки: ${settings.graceTokenN}`,
    "",
    "Изменить: /settings reminder HH:MM | /settings deadline HH:MM | /settings tz Area/City | /settings n 3",
  ].join("\n");
}

/** T38.3/T38.4 — pure command handler: unauthorized reject, view, or update + confirm. */
export function handleSettingsCommand(
  store: Store,
  params: {
    readonly telegramChatId: number;
    readonly isAuthorized: boolean;
    readonly argsText: string;
  },
): { readonly reply: string } {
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
    const updated = updateSettings(store, coreChatId, parsed.patch);
    return { reply: `Готово.\n\n${formatSettingsView(updated)}` };
  } catch (err) {
    if (err instanceof InvalidSettingsError) {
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
    if (!chat || !GROUP_CHAT_TYPES.has(chat.type)) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }

    const isAuthorized = await resolveIsAuthorized(
      ctx.api as AdminApi,
      chat.id,
      ctx.from?.id,
      deps.envAdminIds,
    );
    const result = handleSettingsCommand(deps.store, {
      telegramChatId: chat.id,
      isAuthorized,
      argsText: ctx.match,
    });
    await ctx.reply(result.reply);
  });
}
