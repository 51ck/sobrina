/**
 * Telegram env load (T30.1, T38.2). See
 * .scratch/telegram/issues/01-grammy-group-boot.md,
 * .scratch/telegram/issues/09-settings-admins.md, `.env.example`
 * (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_ADMIN_IDS`).
 */

export type TelegramConfig = {
  readonly botToken: string;
  /** T38.2 — env bot-admin allowlist: Telegram user ids authorized for `/settings` regardless of group admin status. */
  readonly adminIds: ReadonlySet<number>;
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

/** T38.2 — parse a comma-separated list of Telegram user ids; blank/unset -> empty set. Non-numeric entries are dropped, not fatal. */
export function parseAdminIds(raw: string | undefined): ReadonlySet<number> {
  if (!raw?.trim()) return new Set();
  const ids = raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isInteger(id));
  return new Set(ids);
}

/** Read `TELEGRAM_BOT_TOKEN` (required) and `TELEGRAM_BOT_ADMIN_IDS` (optional). Pass `Bun.env` or `process.env` from the boot entry. */
export function loadTelegramConfig(
  env: Record<string, string | undefined>,
): TelegramConfig {
  const botToken = env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!botToken) {
    throw new MissingTelegramEnvError("TELEGRAM_BOT_TOKEN");
  }
  return { botToken, adminIds: parseAdminIds(env["TELEGRAM_BOT_ADMIN_IDS"]) };
}
