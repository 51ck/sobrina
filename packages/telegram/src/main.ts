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
 * `MODEL_ID` is required here (core `loadAgentModelId`): every path that
 * speaks is a real Session turn in the chat's Character voice — Reminders
 * since agent T56, and since T72 the inbound path too, so a bot booting
 * without a model could not answer speech at all. Fail fast instead.
 * That also fixes the order below: the model id resolves *before*
 * `wireInboundHandlers` builds the turn handler that needs it.
 *
 * The Reminder message registry (`reminder.ts`, T35.3) is created once
 * here and shared between the scheduler loop (writes it on post) and
 * the turn handler (reads it for T42's chrome tidy) — same instance,
 * so a button tap can find the Reminder the scheduler just posted.
 */
import {
  createMessageTurnRunner,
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
  const model = loadAgentModelId(env);
  const turnRunnerDeps = { store, hub: sessionHub, model };
  wireInboundHandlers(bot, {
    store,
    sessionHub,
    onTurn: createTurnHandler({
      store,
      sender: bot.api,
      reminderRegistry,
      // T72 — built once at boot (it constructs the agent factory
      // internally, same as the scheduler runners) and deliberately
      // without `hub`: the inbound path already holds this chat's mutex
      // (inbound.ts), so re-entering SessionHub.runTurn would deadlock.
      runSessionTurn: createMessageTurnRunner({ store, model }),
    }),
  });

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

  // T72.4 — failure isolation at the poll loop. Grammy's *default* error
  // handler calls `bot.stop()`, so one unhandled throw out of any handler
  // ends long polling and the bot goes silent until a human restarts it.
  // turn.ts guards its own free-text branch, but the button Check-in
  // branch is not guarded by design (buttoncheckin.ts rethrows anything
  // that isn't DayClosedError/late-fix, sendMessage's retry propagates on
  // a second failure, tidyReminderChrome is bare) — this is what covers
  // them. Log one structured line (same shape as inbound.ts's logTurn)
  // and swallow: a dropped update is strictly better than a dead bot in
  // a chat that expects a daily rhythm. See
  // .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
  bot.catch((err) => {
    console.log(
      JSON.stringify({
        event: "telegram.handler_failed",
        updateId: err.ctx.update.update_id,
        chatId: err.ctx.chat?.id ?? null,
        userId: err.ctx.from?.id ?? null,
        error:
          err.error instanceof Error ? err.error.message : String(err.error),
      }),
    );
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
