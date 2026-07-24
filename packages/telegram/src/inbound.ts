/**
 * Inbound group message handling (T30.3). See
 * .scratch/telegram/issues/01-grammy-group-boot.md.
 *
 * Stub: structured log only, no core writes yet. Session hub wiring
 * lands on T32 (.scratch/telegram/issues/03-inbound-event-session-hub.md).
 */
import type { Bot } from "grammy";

const GROUP_CHAT_TYPES = new Set(["group", "supergroup"]);

export function wireInboundHandlers(bot: Bot): void {
  bot.on("message", (ctx) => {
    if (!GROUP_CHAT_TYPES.has(ctx.chat.type)) return;
    console.log(
      JSON.stringify({
        event: "telegram.message",
        chatId: ctx.chat.id,
        userId: ctx.from?.id ?? null,
        text: ctx.message.text ?? null,
      }),
    );
  });
}
