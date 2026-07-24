/**
 * Checklist join / leave commands — T39. See
 * .scratch/telegram/issues/10-checklist-join-leave-commands.md,
 * spec/checklist.md, spec/telegram-ux.md (Commands).
 *
 * `/join` and `/leave` are self-serve (no admin gate — anyone can join
 * or leave their own Checklist membership). `/remove` reuses T38's
 * admin gate and targets whoever the admin replied to (T39.3) — no
 * separate username-resolution path is built for Phase 1.
 */
import type { Bot } from "grammy";
import { joinChecklist, leaveChecklist, removeFromChecklist } from "@sobri/core";
import type { Store } from "@sobri/core";
import { toChatId, toMemberId } from "./identity.ts";
import { GROUP_CHAT_TYPES } from "./inbound.ts";
import { resolveIsAuthorized, type AdminApi } from "./authz.ts";

const GROUP_ONLY_REPLY = "Это работает только в группах.";
const JOIN_REPLY = "Готово: ты в Чек-листе.";
const LEAVE_REPLY = "Готово: ты вышел(-а) из Чек-листа.";
const REMOVE_USAGE_REPLY =
  "Ответь на сообщение участника командой /remove, чтобы убрать его из Чек-листа.";
const REMOVE_UNAUTHORIZED_REPLY =
  "Эта команда доступна только администраторам чата.";
const REMOVE_OK_REPLY = "Готово: участник убран из Чек-листа.";

/** T39.2 — self-serve join, idempotent (core resets joinedAt on rejoin, no duplicate row). */
export function handleJoin(
  store: Store,
  telegramChatId: number,
  telegramUserId: number,
): { readonly reply: string } {
  joinChecklist(store, toChatId(telegramChatId), toMemberId(telegramUserId));
  return { reply: JOIN_REPLY };
}

/** T39.2 — self-serve leave, safe no-op if absent (core contract, T12.5). */
export function handleLeave(
  store: Store,
  telegramChatId: number,
  telegramUserId: number,
): { readonly reply: string } {
  leaveChecklist(store, toChatId(telegramChatId), toMemberId(telegramUserId));
  return { reply: LEAVE_REPLY };
}

/** T39.3 — admin-only remove, targets the replied-to member; usage error if not a reply. */
export function handleRemove(
  store: Store,
  params: {
    readonly telegramChatId: number;
    readonly isAuthorized: boolean;
    readonly targetTelegramUserId: number | undefined;
  },
): { readonly reply: string } {
  if (!params.isAuthorized) {
    return { reply: REMOVE_UNAUTHORIZED_REPLY };
  }
  if (params.targetTelegramUserId === undefined) {
    return { reply: REMOVE_USAGE_REPLY };
  }
  removeFromChecklist(
    store,
    toChatId(params.telegramChatId),
    toMemberId(params.targetTelegramUserId),
  );
  return { reply: REMOVE_OK_REPLY };
}

export type ChecklistDeps = {
  readonly store: Store;
  readonly envAdminIds: ReadonlySet<number>;
};

export function wireChecklistCommands(bot: Bot, deps: ChecklistDeps): void {
  bot.command("join", async (ctx) => {
    const chat = ctx.chat;
    if (!chat || !GROUP_CHAT_TYPES.has(chat.type)) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }
    if (ctx.from === undefined) return;
    const result = handleJoin(deps.store, chat.id, ctx.from.id);
    await ctx.reply(result.reply);
  });

  bot.command("leave", async (ctx) => {
    const chat = ctx.chat;
    if (!chat || !GROUP_CHAT_TYPES.has(chat.type)) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }
    if (ctx.from === undefined) return;
    const result = handleLeave(deps.store, chat.id, ctx.from.id);
    await ctx.reply(result.reply);
  });

  bot.command("remove", async (ctx) => {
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
    const result = handleRemove(deps.store, {
      telegramChatId: chat.id,
      isAuthorized,
      targetTelegramUserId: ctx.message?.reply_to_message?.from?.id,
    });
    await ctx.reply(result.reply);
  });
}
