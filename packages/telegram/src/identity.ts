/**
 * Identity bridge (T31). See .scratch/telegram/issues/02-identity-bridge.md,
 * tech/architecture.md (adapters map ids), CONTEXT.md.
 *
 * Core verbs take opaque `chatId` / `memberId` strings; Telegram gives
 * numeric chat and user ids. Mapping is a stable, deterministic string
 * format — no lookup table needed, and no cross-chat leakage since
 * Telegram chat ids and user ids are namespaced separately here even
 * though both are just numbers on the Telegram side.
 *
 * Format (documented, not just implied): `tg:chat:<telegramChatId>` /
 * `tg:user:<telegramUserId>`.
 */
import { getOrCreateChat, type ChatSettings } from "@sobri/core";
import type { Store } from "@sobri/core";

export function toChatId(telegramChatId: number | string): string {
  return `tg:chat:${telegramChatId}`;
}

export function toMemberId(telegramUserId: number | string): string {
  return `tg:user:${telegramUserId}`;
}

/** T31.2 — ensure the core chat exists for a Telegram chat, first-sight or not. */
export function ensureChat(
  store: Store,
  telegramChatId: number | string,
): ChatSettings {
  return getOrCreateChat(store, toChatId(telegramChatId));
}
