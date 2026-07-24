/**
 * Telegram env load (T30.1). See .scratch/telegram/issues/01-grammy-group-boot.md,
 * `.env.example` (`TELEGRAM_BOT_TOKEN`, locked on core foundation T4).
 */

export type TelegramConfig = {
  readonly botToken: string;
};

/** Thrown when `TELEGRAM_BOT_TOKEN` is missing or blank. */
export class MissingTelegramEnvError extends Error {
  override readonly name = "MissingTelegramEnvError";

  constructor(readonly envName: string) {
    super(
      `Missing required env ${envName}. Copy .env.example to .env and set ${envName} to a bot token from @BotFather.`,
    );
  }
}

/** Read `TELEGRAM_BOT_TOKEN`. Pass `Bun.env` or `process.env` from the boot entry. */
export function loadTelegramConfig(
  env: Record<string, string | undefined>,
): TelegramConfig {
  const botToken = env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!botToken) {
    throw new MissingTelegramEnvError("TELEGRAM_BOT_TOKEN");
  }
  return { botToken };
}
