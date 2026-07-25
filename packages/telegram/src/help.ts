/**
 * Help + progress command handoff (T43). See
 * .scratch/telegram/issues/14-help-progress-command-handoff.md,
 * spec/telegram-ux.md (Commands), spec/stats.md.
 *
 * `/progress` reads core's `fullStats` (T18.4) directly and replies
 * with the real numbers — no agent-board Session narration exists yet
 * in this repo phase, so this is the "stub" alternative the ticket
 * explicitly allows ("or stub 'ask Sobri' until agent board"), except
 * it's real data rather than a placeholder message.
 */
import { fullStats, type FullStats, type Store } from "@sobri/core";
import type { Bot } from "grammy";
import { isGroupChat } from "./inbound.ts";
import { toChatId, toMemberId } from "./identity.ts";

const GROUP_ONLY_REPLY = "Это работает только в группах.";

/** T43.1 — locked /help text: commands + "talk to Sobri" pointer. */
export const HELP_TEXT = [
  "Команды:",
  "/join — вступить в Чек-лист",
  "/leave — выйти из Чек-листа",
  "/progress — твоя статистика",
  "/settings — настройки чата (администраторы)",
  "",
  "Обо всём остальном — просто напиши в чат, Собри услышит.",
].join("\n");

/** T43.2 — factual stats read from core, no fabricated numbers. */
export function formatProgress(stats: FullStats): string {
  return [
    `Стрик: ${stats.streak}`,
    `Антистрик: ${stats.antistreak}`,
    `Лучший стрик: ${stats.longestStreak}`,
    `Заморозка: ${stats.hasGraceToken ? "есть" : "нет"}`,
    `Трезвых дней: ${stats.totalSoberDays} из ${stats.totalDays}`,
  ].join("\n");
}

export type HelpDeps = {
  readonly store: Store;
};

export function wireHelpCommands(bot: Bot, deps: HelpDeps): void {
  bot.command("help", async (ctx) => {
    if (!isGroupChat(ctx.chat)) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }
    await ctx.reply(HELP_TEXT);
  });

  bot.command("progress", async (ctx) => {
    const chat = ctx.chat;
    if (!isGroupChat(chat) || ctx.from === undefined) {
      await ctx.reply(GROUP_ONLY_REPLY);
      return;
    }
    const stats = fullStats(
      deps.store,
      toChatId(chat.id),
      toMemberId(ctx.from.id),
    );
    await ctx.reply(formatProgress(stats));
  });
}
