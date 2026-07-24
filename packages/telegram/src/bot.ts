/**
 * Grammy bot factory (T30.1). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * Fail-fast on a missing token happens one layer up in {@link
 * loadTelegramConfig} — this factory just turns an already-validated
 * token into a Grammy `Bot` instance.
 */
import { Bot } from "grammy";

export function createBot(botToken: string): Bot {
  const token = botToken.trim();
  if (!token) {
    throw new Error("createBot requires a non-empty botToken");
  }
  return new Bot(token);
}
