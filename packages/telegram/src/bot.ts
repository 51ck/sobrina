/**
 * Grammy bot factory (T30.1). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * The boot entry gets its fail-fast message from {@link
 * loadTelegramConfig}; this factory re-checks defensively since it's
 * exported and callable directly with an unvalidated token.
 */
import { Bot } from "grammy";

export function createBot(botToken: string): Bot {
  const token = botToken.trim();
  if (!token) {
    throw new Error("createBot requires a non-empty botToken");
  }
  return new Bot(token);
}
