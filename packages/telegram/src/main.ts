/**
 * Telegram process entry (T30.2). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * `bun run bot` — loads env, opens the shared core store (identity
 * bridge T31 needs it), starts long polling. Inbound wiring lives in
 * `inbound.ts` (T32); this entry assembles config -> store -> bot ->
 * handlers -> start.
 *
 * T38.1/T39.1 — command handlers (`/settings`, `/join`, `/leave`,
 * `/remove`) are wired **before** the generic `message` catch-all:
 * Grammy's Composer stops at the first handler that doesn't call
 * `next()`, so a command-specific handler registered after the
 * catch-all would never run.
 */
import { loadFoundationConfig, migrate, openStore, SessionHub } from "@sobri/core";
import { loadTelegramConfig } from "./config.ts";
import { createBot } from "./bot.ts";
import { wireInboundHandlers } from "./inbound.ts";
import { wireSettingsCommand } from "./settings.ts";
import { wireChecklistCommands } from "./checklist.ts";
import { createTurnHandler } from "./turn.ts";

export async function main(
  env: Record<string, string | undefined> = Bun.env,
): Promise<void> {
  const foundationConfig = loadFoundationConfig(env);
  const telegramConfig = loadTelegramConfig(env);

  const store = await openStore(foundationConfig.databasePath);
  migrate(store);

  const bot = createBot(telegramConfig.botToken);
  await bot.api.setMyCommands([
    { command: "settings", description: "Настройки чата (администраторы)" },
    { command: "join", description: "Вступить в Чек-лист" },
    { command: "leave", description: "Выйти из Чек-листа" },
  ]);

  wireSettingsCommand(bot, { store, envAdminIds: telegramConfig.adminIds });
  wireChecklistCommands(bot, { store, envAdminIds: telegramConfig.adminIds });

  const sessionHub = new SessionHub();
  wireInboundHandlers(bot, {
    store,
    sessionHub,
    onTurn: createTurnHandler({ store, sender: bot.api }),
  });

  await bot.start({
    onStart: (botInfo) => {
      console.log(`sobri telegram boot ok bot=@${botInfo.username}`);
    },
  });
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
