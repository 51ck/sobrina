import type { Database } from "bun:sqlite";
import type { Store } from "./store.ts";

/** Ordered migration unit. IDs are stable version keys (e.g. `001`). */
export type Migration = {
  readonly id: string;
  up(db: Database): void;
};

/**
 * Migration list (T5.3 skeleton; T5.4 adds `001`).
 * Keep ordered: runner applies pending IDs in array order.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: "001",
    up(db) {
      // Placeholder only — Days/Check-ins/etc. land on later boards.
      db.exec(`
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`);
      db.query(
        "INSERT INTO schema_meta (key, value) VALUES (?, ?)",
      ).run("product_schema", "001-empty");
    },
  },
  {
    // T10.1 — chats (stable core chat id) + chat_settings (Reminder, Deadline,
    // timezone, Grace Token N). See tech/core-tasks.md T10.1, spec/daily-rhythm.md
    // Settings table, CONTEXT.md Grace Token (N default 3).
    id: "002",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_settings (
  chat_id TEXT PRIMARY KEY NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  reminder_time TEXT,
  deadline_time TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  grace_token_n INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
    },
  },
  {
    // T10.2 — Checklist membership (chat + member). See tech/core-tasks.md T10.2,
    // spec/checklist.md, CONTEXT.md Checklist.
    id: "003",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS checklist_members (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  left_at TEXT,
  PRIMARY KEY (chat_id, member_id)
);
`);
    },
  },
  {
    // T10.3 — days (chat + Day key + open/closed). Day key = Reminder-cycle
    // evening date (ADR 0002). See tech/core-tasks.md T10.3, CONTEXT.md Day.
    id: "004",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS days (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  reminder_at TEXT,
  deadline_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT,
  PRIMARY KEY (chat_id, day_key)
);
`);
    },
  },
  {
    // T10.4 — check_ins (chat, member, Day key, status, token-spend flag).
    // Statuses: sober | minor_slip | major_slip only (CONTEXT.md Check-in).
    // See tech/core-tasks.md T10.4, spec/stats.md.
    id: "005",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS check_ins (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sober', 'minor_slip', 'major_slip')),
  spent_grace_token INTEGER NOT NULL DEFAULT 0 CHECK (spent_grace_token IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, member_id, day_key),
  FOREIGN KEY (chat_id, day_key) REFERENCES days(chat_id, day_key) ON DELETE CASCADE
);
`);
    },
  },
  {
    // T10.5 — Grace Token state per Checklist member (cap 1 = present 0|1).
    // See tech/core-tasks.md T10.5, ADR 0001, CONTEXT.md Grace Token.
    id: "006",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS grace_tokens (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  present INTEGER NOT NULL DEFAULT 0 CHECK (present IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, member_id)
);
`);
    },
  },
  {
    // T25.1 — Character field on chat_settings: 'unset' | pan | artemis |
    // apollo | hestia. No DB CHECK constraint, matching the sibling
    // columns' style (timezone/grace_token_n are validated in TS only,
    // not at the schema level) — see character.ts's closed-catalog
    // validation. See tech/core-tasks.md T25, character-tasks.md T70,
    // CONTEXT.md (Character).
    id: "007",
    up(db) {
      db.exec(
        `ALTER TABLE chat_settings ADD COLUMN character TEXT NOT NULL DEFAULT 'unset';`,
      );
    },
  },
  {
    // T63.1/T63.2/T63.3 — Member Profile (member-keyed, crosses chats),
    // Chat Profile (chat-scoped), Diary notes (chat + Day key + seq).
    // Day key is deliberately NOT FK'd to `days` — a Session can close
    // in a chat with no ledger Day. See ADR 0008, ADR 0009,
    // .scratch/memory/issues/01-memory-schema-store-verbs.md.
    id: "008",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS member_profiles (
  member_id TEXT PRIMARY KEY NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  body_chars INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  revision INTEGER NOT NULL DEFAULT 0,
  source TEXT
);

CREATE TABLE IF NOT EXISTS chat_profiles (
  chat_id TEXT PRIMARY KEY NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  body_chars INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  revision INTEGER NOT NULL DEFAULT 0,
  source TEXT
);

CREATE TABLE IF NOT EXISTS diary_notes (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  body TEXT NOT NULL,
  body_chars INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  revision INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  PRIMARY KEY (chat_id, day_key, seq)
);

CREATE UNIQUE INDEX IF NOT EXISTS diary_notes_source_uidx
  ON diary_notes (chat_id, day_key, source)
  WHERE source IS NOT NULL;
`);
    },
  },
  {
    // T74.1/T74.2 — identity strip on Member Profile (not a separate CRM
    // table): Telegram display name / username, self-stated address form,
    // grammatical gender. See ADR 0009,
    // .scratch/memory/issues/02-member-identity.md.
    id: "009",
    up(db) {
      db.exec(`
ALTER TABLE member_profiles ADD COLUMN display_name TEXT;
ALTER TABLE member_profiles ADD COLUMN username TEXT;
ALTER TABLE member_profiles ADD COLUMN address_form TEXT;
ALTER TABLE member_profiles ADD COLUMN gender TEXT NOT NULL DEFAULT 'unknown';
`);
    },
  },
];

const MIGRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

function ensureMigrationsTable(db: Database): void {
  db.exec(MIGRATIONS_TABLE);
}

function isApplied(db: Database, id: string): boolean {
  const row = db
    .query("SELECT 1 AS ok FROM schema_migrations WHERE id = ?")
    .get(id) as { ok: number } | null;
  return row !== null;
}

function recordApplied(db: Database, id: string): void {
  db.query("INSERT INTO schema_migrations (id) VALUES (?)").run(id);
}

/**
 * Apply pending migrations in order. Creates `schema_migrations` if needed.
 * Idempotent: already-applied IDs are skipped.
 */
export function migrate(store: Store): void {
  const { db } = store;
  ensureMigrationsTable(db);
  for (const migration of MIGRATIONS) {
    if (isApplied(db, migration.id)) continue;
    const run = db.transaction(() => {
      migration.up(db);
      recordApplied(db, migration.id);
    });
    run();
  }
}
