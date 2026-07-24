/**
 * Admin authorization gate (T38.2). See
 * .scratch/telegram/issues/09-settings-admins.md. Shared by `/settings`
 * (T38) and the Character picker (T44 — "same gate as other `/settings`
 * fields", spec/telegram-ux.md).
 *
 * Authorized = Telegram group admin **or** in the env bot-admin
 * allowlist ({@link parseAdminIds} in `config.ts`) — either is enough.
 */

export type AdminApi = {
  getChatAdministrators(
    chatId: number | string,
  ): Promise<{ readonly user: { readonly id: number } }[]>;
};

/** Pure combine step — test this directly; {@link resolveIsAuthorized} fetches `chatAdminIds` for you. */
export function isAuthorizedAdmin(
  userId: number | undefined,
  envAdminIds: ReadonlySet<number>,
  chatAdminIds: ReadonlySet<number>,
): boolean {
  if (userId === undefined) return false;
  return envAdminIds.has(userId) || chatAdminIds.has(userId);
}

/** T38.2 — env allowlist short-circuits before the `getChatAdministrators` API call. */
export async function resolveIsAuthorized(
  api: AdminApi,
  chatId: number,
  userId: number | undefined,
  envAdminIds: ReadonlySet<number>,
): Promise<boolean> {
  if (userId === undefined) return false;
  if (envAdminIds.has(userId)) return true;
  const admins = await api.getChatAdministrators(chatId);
  const chatAdminIds = new Set(admins.map((admin) => admin.user.id));
  return isAuthorizedAdmin(userId, envAdminIds, chatAdminIds);
}
