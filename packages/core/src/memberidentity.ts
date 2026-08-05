/**
 * Member identity strip (T74). See
 * .scratch/memory/issues/02-member-identity.md, spec/memory.md,
 * ADR 0009.
 *
 * Structured columns on `member_profiles` (not a separate CRM table):
 * Telegram display name / username, self-stated address form, and
 * grammatical gender. Free-form Profile body stays prose (ADR 0003);
 * this strip is what the roster read verb returns every turn (T64).
 */
import { listChecklist } from "./checklist.ts";
import { withChatMemoryLock } from "./memory.ts";
import type { Store } from "./store.ts";

export type MemberGender = "male" | "female" | "unknown";

export type MemberIdentity = {
  readonly memberId: string;
  readonly displayName: string | null;
  readonly username: string | null;
  readonly addressForm: string | null;
  readonly gender: MemberGender;
  /** Preferred address for speech: address form, else Telegram display name. */
  readonly name: string | null;
};

/** One Checklist member's identity strip for turn injection (T74.4 / T64). */
export type RosterEntry = {
  readonly memberId: string;
  readonly name: string | null;
  readonly addressForm: string | null;
  readonly gender: MemberGender;
};

export type TelegramIdentityTouch = {
  readonly displayName: string;
  readonly username?: string | null;
};

function requireId(label: string, value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} must be non-empty`);
  }
  return trimmed;
}

function requireGender(value: MemberGender): MemberGender {
  if (value !== "male" && value !== "female" && value !== "unknown") {
    throw new Error(`gender must be male, female, or unknown (got ${String(value)})`);
  }
  return value;
}

function toGender(raw: string | null | undefined): MemberGender {
  if (raw === "male" || raw === "female" || raw === "unknown") {
    return raw;
  }
  return "unknown";
}

function preferredName(
  addressForm: string | null,
  displayName: string | null,
): string | null {
  return addressForm ?? displayName;
}

type IdentityRow = {
  member_id: string;
  display_name: string | null;
  username: string | null;
  address_form: string | null;
  gender: string;
};

function identityFromRow(row: IdentityRow): MemberIdentity {
  const displayName = row.display_name;
  const addressForm = row.address_form;
  return {
    memberId: row.member_id,
    displayName,
    username: row.username,
    addressForm,
    gender: toGender(row.gender),
    name: preferredName(addressForm, displayName),
  };
}

function readIdentityRow(
  store: Store,
  memberId: string,
): IdentityRow | null {
  return store.db
    .query(
      `SELECT member_id, display_name, username, address_form, gender
       FROM member_profiles WHERE member_id = ?`,
    )
    .get(memberId) as IdentityRow | null;
}

/** Read the identity strip; `null` when no Member Profile row exists yet. */
export function getMemberIdentity(
  store: Store,
  memberId: string,
): MemberIdentity | null {
  const id = requireId("memberId", memberId);
  const row = readIdentityRow(store, id);
  return row === null ? null : identityFromRow(row);
}

/**
 * T74.1 — capture / refresh Telegram `first_name` (+ optional username).
 * Never touches a self-stated address form or gender.
 */
export async function touchMemberTelegramIdentity(
  store: Store,
  chatId: string,
  memberId: string,
  touch: TelegramIdentityTouch,
): Promise<MemberIdentity> {
  const mid = requireId("memberId", memberId);
  const displayName = requireId("displayName", touch.displayName);
  const username =
    touch.username === undefined || touch.username === null
      ? null
      : touch.username.trim() || null;

  return withChatMemoryLock(chatId, () => {
    const existing = readIdentityRow(store, mid);
    if (existing === null) {
      store.db
        .query(
          `INSERT INTO member_profiles
             (member_id, body, body_chars, revision, display_name, username, gender)
           VALUES (?, '', 0, 1, ?, ?, 'unknown')`,
        )
        .run(mid, displayName, username);
    } else {
      store.db
        .query(
          `UPDATE member_profiles
           SET display_name = ?, username = ?,
               updated_at = datetime('now')
           WHERE member_id = ?`,
        )
        .run(displayName, username, mid);
    }
    const written = readIdentityRow(store, mid);
    if (written === null) {
      throw new Error("touchMemberTelegramIdentity: row missing after write");
    }
    return identityFromRow(written);
  });
}

/**
 * T74.2 — self-stated address form («зови Серёга»). Writer (T66) calls
 * this when the person states one; inbound Telegram names never do.
 */
export async function setMemberAddressForm(
  store: Store,
  chatId: string,
  memberId: string,
  addressForm: string,
): Promise<MemberIdentity> {
  const mid = requireId("memberId", memberId);
  const form = requireId("addressForm", addressForm);

  return withChatMemoryLock(chatId, () => {
    const existing = readIdentityRow(store, mid);
    if (existing === null) {
      store.db
        .query(
          `INSERT INTO member_profiles
             (member_id, body, body_chars, revision, address_form, gender)
           VALUES (?, '', 0, 1, ?, 'unknown')`,
        )
        .run(mid, form);
    } else {
      store.db
        .query(
          `UPDATE member_profiles
           SET address_form = ?, updated_at = datetime('now')
           WHERE member_id = ?`,
        )
        .run(form, mid);
    }
    const written = readIdentityRow(store, mid);
    if (written === null) {
      throw new Error("setMemberAddressForm: row missing after write");
    }
    return identityFromRow(written);
  });
}

/**
 * T74.2 — grammatical gender the person stated. Defaults stay `unknown`
 * until this runs; guessing from a name is out of scope.
 */
export async function setMemberGender(
  store: Store,
  chatId: string,
  memberId: string,
  gender: MemberGender,
): Promise<MemberIdentity> {
  const mid = requireId("memberId", memberId);
  const g = requireGender(gender);

  return withChatMemoryLock(chatId, () => {
    const existing = readIdentityRow(store, mid);
    if (existing === null) {
      store.db
        .query(
          `INSERT INTO member_profiles
             (member_id, body, body_chars, revision, gender)
           VALUES (?, '', 0, 1, ?)`,
        )
        .run(mid, g);
    } else {
      store.db
        .query(
          `UPDATE member_profiles
           SET gender = ?, updated_at = datetime('now')
           WHERE member_id = ?`,
        )
        .run(g, mid);
    }
    const written = readIdentityRow(store, mid);
    if (written === null) {
      throw new Error("setMemberGender: row missing after write");
    }
    return identityFromRow(written);
  });
}

/**
 * T74.4 — identity strip for a chat's active Checklist members,
 * oldest-join-first (same order as {@link listChecklist}). Cheap enough
 * for every turn; T64 injects it.
 */
export function listChatRoster(
  store: Store,
  chatId: string,
): RosterEntry[] {
  return listChecklist(store, chatId).map((member) => {
    const identity = getMemberIdentity(store, member.memberId);
    return {
      memberId: member.memberId,
      name: identity?.name ?? null,
      addressForm: identity?.addressForm ?? null,
      gender: identity?.gender ?? "unknown",
    };
  });
}

/**
 * T74.3 — one roster line for prompt injection. Unknown gender never
 * invents a gendered ending; known gender is stated for grammar only.
 */
export function formatRosterLine(entry: RosterEntry): string {
  const label = entry.name ?? entry.memberId;
  switch (entry.gender) {
    case "male":
      return `${label} — мужской род`;
    case "female":
      return `${label} — женский род`;
    case "unknown":
      return `${label} — род неизвестен, без родовых окончаний`;
  }
}
