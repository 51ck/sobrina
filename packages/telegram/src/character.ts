/**
 * Character force-choose gate + admin title sync (T44). See
 * .scratch/telegram/issues/15-character-settings-force-choose-admin-title.md,
 * core `character.ts` (T25), spec/character.md, spec/telegram-ux.md.
 *
 * Character *setting* (the `/settings character <id>` field) lives in
 * `settings.ts` alongside Reminder/Deadline/TZ/N, reusing the same
 * admin gate (`authz.ts`) — this module owns the two Telegram-only
 * pieces: the RU code-name map for `setChatAdministratorCustomTitle`,
 * and the force-choose predicate.
 */
import type { CharacterId, Character } from "@sobri/core";

/** Face code names in Russian (spec/telegram-ux.md — admin custom title). */
export const CHARACTER_CODE_NAMES: Record<CharacterId, string> = {
  pan: "Пан",
  artemis: "Артемида",
  apollo: "Аполлон",
  hestia: "Гестия",
};

/**
 * T44.2 — until a face is chosen, only the setup/choose surface should
 * run; no Check-in personality Session voice. No personality Session
 * exists yet in this repo phase (agent board, unbuilt) — this
 * predicate is the ready-made gate for whichever future turn handler
 * adds one; nothing to wire it into today.
 */
export function requiresCharacterChoice(character: Character): boolean {
  return character === "unset";
}

export type TitleSyncApi = {
  setChatAdministratorCustomTitle(
    chatId: number | string,
    userId: number,
    customTitle: string,
  ): Promise<true>;
};

export type TitleSyncResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/**
 * T44.3/T44.4 — best-effort admin title sync to the face's RU code
 * name. Failure (bot not an admin, API rejects) never rolls back the
 * already-saved Character — caller decides how to warn.
 */
export async function syncAdminTitle(
  api: TitleSyncApi,
  chatId: number | string,
  botUserId: number,
  characterId: CharacterId,
): Promise<TitleSyncResult> {
  try {
    await api.setChatAdministratorCustomTitle(
      chatId,
      botUserId,
      CHARACTER_CODE_NAMES[characterId],
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
