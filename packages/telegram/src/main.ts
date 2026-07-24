/**
 * Telegram process entry (T30.2). See .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * `bun run bot` — loads `TELEGRAM_BOT_TOKEN`, starts long polling. Group
 * message wiring lives in `inbound.ts` (T32); this entry just assembles
 * config -> bot -> handlers -> start.
 */
import { loadTelegramConfig } from "./config.ts";
import { createBot } from "./bot.ts";
import { wireInboundHandlers } from "./inbound.ts";

export async function main(
  env: Record<string, string | undefined> = Bun.env,
): Promise<void> {
  const config = loadTelegramConfig(env);
  const bot = createBot(config.botToken);
  wireInboundHandlers(bot);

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
