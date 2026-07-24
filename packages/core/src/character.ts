/**
 * Chat Character durable setting (T25). See
 * .scratch/core/issues/16-chat-character-durable-setting.md,
 * .scratch/character/spec.md (T70), spec/character.md, CONTEXT.md
 * (Character).
 *
 * One persistent Character face per chat: `unset` until an admin
 * force-chooses one of the closed catalog (`pan` | `artemis` |
 * `apollo` | `hestia`, CONTEXT.md). This module owns validation and
 * the write path only — no `setChatAdministratorCustomTitle` sync,
 * that's telegram board T44. The raw value is also readable straight
 * off {@link import("./settings.ts").ChatSettings.character} for
 * callers that already have a `ChatSettings` in hand (T25.5).
 */
import { getOrCreateChat } from "./settings.ts";
import type { Store } from "./store.ts";

/** Closed catalog (CONTEXT.md) — no custom/user-authored faces. */
export const CHARACTER_CATALOG = [
  "pan",
  "artemis",
  "apollo",
  "hestia",
] as const;

export type CharacterId = (typeof CHARACTER_CATALOG)[number];
export type Character = CharacterId | "unset";

export const UNSET_CHARACTER: Character = "unset";

/** Thrown by {@link setCharacter} for anything outside `unset` + the closed catalog. */
export class InvalidCharacterError extends Error {
  override readonly name = "InvalidCharacterError";

  constructor(readonly value: string) {
    super(
      `Invalid Character id: "${value}". Must be one of: unset, ${CHARACTER_CATALOG.join(", ")}`,
    );
  }
}

function requireChatId(chatId: string): string {
  const trimmed = chatId.trim();
  if (!trimmed) {
    throw new Error("chatId must be non-empty");
  }
  return trimmed;
}

function isValidCharacter(value: string): value is Character {
  return (
    value === UNSET_CHARACTER ||
    (CHARACTER_CATALOG as readonly string[]).includes(value)
  );
}

/**
 * T25.2/T25.3 — read the chat's Character, `unset` on a brand-new chat
 * (matches `chat_settings.character`'s DB default). Ensures the chat
 * exists first, mirroring {@link getOrCreateChat}'s pattern elsewhere
 * in the package.
 */
export function getCharacter(store: Store, chatId: string): Character {
  const id = requireChatId(chatId);
  const value = getOrCreateChat(store, id).character;
  if (!isValidCharacter(value)) {
    // Column is written only by setCharacter (validated) or the schema
    // DEFAULT 'unset' — this should be unreachable in practice, but a
    // loud throw beats a silently-unsound cast if that guarantee ever
    // breaks (e.g. a future raw-SQL mistake elsewhere in the package).
    throw new InvalidCharacterError(value);
  }
  return value;
}

/**
 * T25.2 — set the chat's Character. Throws {@link
 * InvalidCharacterError} for anything outside `unset` + the closed
 * catalog; no title side effects (telegram board T44 owns that).
 */
export function setCharacter(
  store: Store,
  chatId: string,
  character: string,
): Character {
  const id = requireChatId(chatId);
  if (!isValidCharacter(character)) {
    throw new InvalidCharacterError(character);
  }
  getOrCreateChat(store, id);
  store.db
    .query(
      "UPDATE chat_settings SET character = ?, updated_at = datetime('now') WHERE chat_id = ?",
    )
    .run(character, id);
  return character;
}
