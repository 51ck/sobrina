/**
 * Identity bridge (T31). See .scratch/telegram/issues/02-identity-bridge.md,
 * tech/architecture.md (adapters map ids), CONTEXT.md.
 *
 * Core verbs take opaque `chatId` / `memberId` strings; Telegram gives
 * numeric chat and user ids. Mapping is a stable, deterministic string
 * format — no lookup table needed. Chat ids and user ids are namespaced
 * separately here (`tg:chat:` / `tg:user:`) even though both are just
 * numbers on the Telegram side, so a chat id can never be mistaken for a
 * member id.
 *
 * Namespacing is not a privacy boundary for member facts: the Member
 * Profile is member-keyed and deliberately crosses chats ([ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)).
 * A name or gender learned in one group is known in the next. Chat-scoped
 * stores (Chat Profile, Diary, Checklist) stay chat-scoped.
 *
 * Format (documented, not just implied): `tg:chat:<telegramChatId>` /
 * `tg:user:<telegramUserId>`.
 */
import { getOrCreateChat, type ChatSettings } from "@sobri/core";
import type { Store } from "@sobri/core";

const CHAT_ID_PREFIX = "tg:chat:";
const MEMBER_ID_PREFIX = "tg:user:";

export function toChatId(telegramChatId: number): string {
  return `${CHAT_ID_PREFIX}${telegramChatId}`;
}

export function toMemberId(telegramUserId: number): string {
  return `${MEMBER_ID_PREFIX}${telegramUserId}`;
}

/** Thrown by {@link fromChatId} for a string that isn't a `tg:chat:<id>` core chatId. */
export class InvalidCoreChatIdError extends Error {
  override readonly name = "InvalidCoreChatIdError";

  constructor(readonly coreChatId: string) {
    super(`Not a Telegram core chatId: "${coreChatId}"`);
  }
}

/**
 * Inverse of {@link toChatId} — needed when core hands back a bare
 * `chatId` (e.g. scheduler {@link import("@sobri/core").WakeIntent})
 * and the adapter must resolve the real Telegram chat to send to.
 */
export function fromChatId(coreChatId: string): number {
  if (!coreChatId.startsWith(CHAT_ID_PREFIX)) {
    throw new InvalidCoreChatIdError(coreChatId);
  }
  const id = Number(coreChatId.slice(CHAT_ID_PREFIX.length));
  if (!Number.isInteger(id)) {
    throw new InvalidCoreChatIdError(coreChatId);
  }
  return id;
}

/** T31.2 — ensure the core chat exists for a Telegram chat, first-sight or not. */
export function ensureChat(store: Store, telegramChatId: number): ChatSettings {
  return getOrCreateChat(store, toChatId(telegramChatId));
}
