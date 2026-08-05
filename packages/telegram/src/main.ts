/**
 * Telegram process entry (T30.2). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * `bun run bot` — loads env, opens the shared core store (identity
 * bridge T31 needs it), starts long polling **and** the scheduler loop
 * (T41). Inbound wiring lives in `inbound.ts` (T32); this entry
 * assembles config -> store -> bot -> handlers -> scheduler -> start.
 *
 * T78 — polling runs through `@grammyjs/runner` instead of `bot.start()`:
 * updates are processed **concurrently across chats, sequentially within
 * one**. `bot.start()` awaits each update's handler before fetching the
 * next, and since T72 the handler contains a model round-trip, so one
 * member's message in one group stalled delivery for every chat the bot
 * serves — seconds normally, up to `SESSION_TURN_TIMEOUT_MS` when a
 * provider hangs. The per-chat `SessionHub` mutex cannot help: it
 * serialises turns *inside* a chat, while the blocking sat one layer
 * above in the shared update loop. `sequentialize` keyed by chat id
 * restores the in-chat ordering the runner would otherwise drop (the
 * SessionHub and inbound.ts's T72 ordering both depend on it), and is
 * registered first so it covers every slow handler below. See
 * .scratch/phase1-gaps/issues/03-poll-loop-head-of-line-blocking.md.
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
  awaitPendingMemoryWriters,
  createMemoryWriterIdleClose,
  createMessageTurnRunner,
  createProductionMemoryWriterFactory,
  createReminderTurnRunner,
  createSummaryTurnRunner,
  loadAgentModelId,
  loadFoundationConfig,
  migrate,
  openStore,
  pendingMemoryWriterCount,
  SessionHub,
} from "@sobri/core";
import { run, sequentialize } from "@grammyjs/runner";
import type { Context } from "grammy";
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

/**
 * T78 — upper bound on the in-flight drain at shutdown.
 *
 * `runner.stop()` waits for every running handler, and a handler is a
 * Session turn that turn.ts only gives up on after
 * `SESSION_TURN_TIMEOUT_MS` (60s). Waiting that long is its own outage:
 * process supervisors (systemd `TimeoutStopSec`, Docker/Compose stop,
 * Kubernetes `terminationGracePeriodSeconds`) follow SIGTERM with
 * SIGKILL after ~10s by default, so an unbounded drain just gets killed
 * anyway — with no log line explaining what was lost. This value must
 * stay **below** the supervisor's own kill timeout, so the deadline
 * belongs to us and we always get the exit line out.
 */
const SHUTDOWN_DRAIN_TIMEOUT_MS = 8_000;

export async function main(
  env: Record<string, string | undefined> = Bun.env,
): Promise<void> {
  const foundationConfig = loadFoundationConfig(env);
  const telegramConfig = loadTelegramConfig(env);

  const store = await openStore(foundationConfig.databasePath);
  migrate(store);

  const bot = createBot(telegramConfig.botToken);

  // T78 — first middleware, ahead of every handler that can be slow: the
  // runner below hands out updates concurrently, and this is what keeps
  // two messages from the same chat in arrival order. Updates without a
  // chat (e.g. `my_chat_member` edge cases) key to `undefined`, which
  // sequentialize leaves unconstrained — correct, nothing in this process
  // orders those against a chat.
  bot.use(sequentialize((ctx: Context) => ctx.chat?.id.toString()));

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

  const model = loadAgentModelId(env);
  // T66 — sole automatic memory write path on Session idle close.
  // createWriter is injected so tests can swap a fake with no network.
  const sessionHub = new SessionHub({
    onIdleClose: createMemoryWriterIdleClose({
      store,
      createWriter: createProductionMemoryWriterFactory({ model }),
    }),
  });
  const reminderRegistry = createReminderMessageRegistry();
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
      // T73.2 — `recorder` is the hub's append-only transcript face, not
      // the hub as a lock: it cannot re-enter runTurn.
      runSessionTurn: createMessageTurnRunner({
        store,
        model,
        recorder: sessionHub,
        // T64.3 — inject T73 ring into turn instructions.
        readTranscript: (chatId) => sessionHub.readTranscript(chatId),
      }),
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

  // T78 — `run()` has no `onStart` hook, so resolve bot info explicitly
  // and keep the boot line byte-identical (ops greps for it).
  await bot.init();
  console.log(`sobri telegram boot ok bot=@${bot.botInfo.username}`);

  // Concurrency cap is set explicitly rather than left at the runner's
  // default of 500: with sequentialize keyed by chat, this is the number
  // of *distinct chats* whose turns — each one a model round-trip — may
  // be in flight at once. Tunable; Phase 3 revisits it together with the
  // other rate/spend caps.
  const runner = run(bot, { sink: { concurrency: 25 } });

  // T78 — graceful shutdown. Without this the process died mid-flight on
  // every deploy or restart, and with the concurrency above that is up to
  // 25 in-flight Session turns killed at once — each one a member's
  // message that got no reply and never will. `runner.stop()` stops
  // fetching, interrupts the pending `getUpdates`, and resolves once all
  // running middleware is done; `runner.size()` is the number of updates
  // still being processed, which is what makes a lossy deploy visible.
  // Registered here rather than at module scope on purpose: the handlers
  // need the runner, and `main()` is imported by tests. See
  // .scratch/phase1-gaps/issues/03-poll-loop-head-of-line-blocking.md.
  //
  // T66.9 — on SIGTERM: stop inbound (runner.stop), force-close open
  // Sessions (schedules writers), await pending writers under the same
  // bounded deadline as the poll drain.
  let shuttingDown = false;
  const shutdown = async (signal: "SIGTERM" | "SIGINT"): Promise<void> => {
    if (shuttingDown) {
      // Second signal during the drain — an operator hitting Ctrl-C twice
      // means "now". Do not queue another drain; abandon the turns still
      // in flight and say so.
      console.log(
        JSON.stringify({
          event: "telegram.shutdown_forced",
          signal,
          inFlight: runner.size(),
        }),
      );
      process.exit(1);
    }
    shuttingDown = true;

    const inFlightAtSignal = runner.size();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drained: boolean;
    let writersDrained = false;
    try {
      drained = await Promise.race([
        // A rejected stop is still a stop: log it as undrained rather
        // than letting it escape into an unhandled rejection.
        (async () => {
          const ok = await runner.stop().then(
            () => true,
            () => false,
          );
          await sessionHub.forceCloseAll();
          writersDrained = await awaitPendingMemoryWriters(
            SHUTDOWN_DRAIN_TIMEOUT_MS,
          );
          return ok && writersDrained;
        })(),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => {
            resolve(false);
          }, SHUTDOWN_DRAIN_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }

    // Same structured-JSON shape as inbound.ts's logTurn and the T72.4
    // `bot.catch` line above.
    console.log(
      JSON.stringify({
        event: "telegram.shutdown",
        signal,
        drained,
        writersDrained,
        deadlineMs: SHUTDOWN_DRAIN_TIMEOUT_MS,
        inFlightAtSignal,
        // Non-zero here with `drained: false` = turns dropped by this
        // deploy.
        inFlightAtExit: runner.size(),
        pendingWritersAtExit: pendingMemoryWriterCount(),
      }),
    );
    process.exit(0);
  };

  // Once per signal; re-entry is handled by the `shuttingDown` guard, not
  // by re-registering.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }

  // Stay alive until the runner stops, as `bot.start()` did.
  await runner.task();
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
