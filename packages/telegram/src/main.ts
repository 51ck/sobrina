/**
 * Telegram process entry (T30.2). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * `bun run bot` — loads env, opens the shared core store (identity
 * bridge T31 needs it), starts long polling **and** the scheduler loop
 * (T41). Inbound wiring lives in `inbound.ts` (T32); this entry
 * assembles config -> store -> bot -> handlers -> scheduler -> start.
 *
 * T38.1/T39.1/T43.3 — command handlers (`/settings`, `/join`, `/leave`,
 * `/remove`, `/help`, `/progress`) are wired **before** the generic
 * `message` catch-all: Grammy's Composer stops at the first handler
 * that doesn't call `next()`, so a command-specific handler registered
 * after the catch-all would never run. Same rule for `wireSettingsMenu`'s
 * `settings:`-prefixed `callback_query` filter — it must run before
 * `wireInboundHandlers`' unconditional `callback_query` catch-all, or the
 * catch-all would consume every settings-menu button tap first.
 *
 * `MODEL_ID` is required here (core `loadAgentModelId`): since agent T56
 * the Reminder is a real Session turn in the chat's Character voice, so a
 * bot booting without a model would post voiceless Reminders — fail fast
 * instead.
 *
 * The Reminder message registry (`reminder.ts`, T35.3) is created once
 * here and shared between the scheduler loop (writes it on post) and
 * the turn handler (reads it for T42's chrome tidy) — same instance,
 * so a button tap can find the Reminder the scheduler just posted.
 */
import {
  createReminderTurnRunner,
  createSummaryTurnRunner,
  loadAgentModelId,
  loadFoundationConfig,
  migrate,
  openStore,
  SessionHub,
} from "@sobri/core";
import { loadTelegramConfig } from "./config.ts";
import { createBot } from "./bot.ts";
import { wireInboundHandlers } from "./inbound.ts";
import { wireSettingsCommand } from "./settings.ts";
import { wireSettingsMenu } from "./settingsmenu.ts";
import { wireChecklistCommands } from "./checklist.ts";
import { wireHelpCommands } from "./help.ts";
import { createTurnHandler } from "./turn.ts";
import { createReminderMessageRegistry } from "./reminder.ts";
import { startSchedulerLoop } from "./scheduler.ts";

export async function main(
  env: Record<string, string | undefined> = Bun.env,
): Promise<void> {
  const foundationConfig = loadFoundationConfig(env);
  const telegramConfig = loadTelegramConfig(env);

  const store = await openStore(foundationConfig.databasePath);
  migrate(store);

  const bot = createBot(telegramConfig.botToken);
  await bot.api.setMyCommands([
    { command: "help", description: "Список команд" },
    { command: "progress", description: "Твоя статистика" },
    { command: "settings", description: "Настройки чата (администраторы)" },
    { command: "join", description: "Вступить в Чек-лист" },
    { command: "leave", description: "Выйти из Чек-листа" },
  ]);

  wireHelpCommands(bot, { store });
  wireSettingsCommand(bot, { store, envAdminIds: telegramConfig.adminIds });
  // Button-menu callbacks, same admin gate as the command above — must be
  // wired before wireInboundHandlers' unconditional callback_query
  // catch-all (see settingsmenu.ts's wireSettingsMenu doc comment).
  wireSettingsMenu(bot, { store, envAdminIds: telegramConfig.adminIds });
  wireChecklistCommands(bot, { store, envAdminIds: telegramConfig.adminIds });

  const sessionHub = new SessionHub();
  const reminderRegistry = createReminderMessageRegistry();
  wireInboundHandlers(bot, {
    store,
    sessionHub,
    onTurn: createTurnHandler({ store, sender: bot.api, reminderRegistry }),
  });

  const turnRunnerDeps = {
    store,
    hub: sessionHub,
    model: loadAgentModelId(env),
  };
  startSchedulerLoop({
    store,
    hub: sessionHub,
    sender: bot.api,
    reminderRegistry,
    // Agent T56/T57 — core runs the Reminder and Summary Session turns;
    // this process only posts what they return.
    runReminderTurn: createReminderTurnRunner(turnRunnerDeps),
    runSummaryTurn: createSummaryTurnRunner(turnRunnerDeps),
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
