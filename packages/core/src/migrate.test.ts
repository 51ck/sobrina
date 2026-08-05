import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "./migrate.ts";
import { openStore, type Store } from "./store.ts";

/** Shared temp DB harness for migration slice tests. */
function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-migrate-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T10.1 — chats + chat_settings migration", () => {
  const { freshStore } = useMigratedStore();

  test("creates chats + chat_settings tables", async () => {
    const store = await freshStore();
    const tables = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('chats', 'chat_settings')",
      )
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name).sort()).toEqual([
      "chat_settings",
      "chats",
    ]);
  });

  test("chat_settings.grace_token_n defaults to 3", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query("INSERT INTO chat_settings (chat_id) VALUES (?)")
      .run("chat-1");

    const row = store.db
      .query("SELECT grace_token_n, timezone FROM chat_settings WHERE chat_id = ?")
      .get("chat-1") as { grace_token_n: number; timezone: string };

    expect(row.grace_token_n).toBe(3);
    expect(row.timezone).toBe("UTC");
  });

  test("chat_settings row is removed when chat is deleted (ON DELETE CASCADE)", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query("INSERT INTO chat_settings (chat_id) VALUES (?)")
      .run("chat-1");

    store.db.query("DELETE FROM chats WHERE id = ?").run("chat-1");

    const row = store.db
      .query("SELECT 1 AS ok FROM chat_settings WHERE chat_id = ?")
      .get("chat-1");
    expect(row).toBeNull();
  });
});

describe("T10.2 — checklist_members migration", () => {
  const { freshStore } = useMigratedStore();

  test("creates checklist_members table", async () => {
    const store = await freshStore();
    const row = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'checklist_members'",
      )
      .get() as { name: string } | null;
    expect(row?.name).toBe("checklist_members");
  });

  test("stores chat + member with join/leave timestamps", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query(
        "INSERT INTO checklist_members (chat_id, member_id) VALUES (?, ?)",
      )
      .run("chat-1", "member-1");

    const row = store.db
      .query(
        "SELECT chat_id, member_id, joined_at, left_at FROM checklist_members WHERE chat_id = ? AND member_id = ?",
      )
      .get("chat-1", "member-1") as {
      chat_id: string;
      member_id: string;
      joined_at: string;
      left_at: string | null;
    };

    expect(row.chat_id).toBe("chat-1");
    expect(row.member_id).toBe("member-1");
    expect(row.joined_at).toBeTruthy();
    expect(row.left_at).toBeNull();

    store.db
      .query(
        "UPDATE checklist_members SET left_at = datetime('now') WHERE chat_id = ? AND member_id = ?",
      )
      .run("chat-1", "member-1");

    const left = store.db
      .query(
        "SELECT left_at FROM checklist_members WHERE chat_id = ? AND member_id = ?",
      )
      .get("chat-1", "member-1") as { left_at: string };
    expect(left.left_at).toBeTruthy();
  });
});

describe("T10.3 — days migration", () => {
  const { freshStore } = useMigratedStore();

  test("creates days table", async () => {
    const store = await freshStore();
    const row = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'days'",
      )
      .get() as { name: string } | null;
    expect(row?.name).toBe("days");
  });

  test("stores chat + day_key with open/closed status and cycle metadata", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query(
        "INSERT INTO days (chat_id, day_key, reminder_at, deadline_at) VALUES (?, ?, ?, ?)",
      )
      .run("chat-1", "2026-07-21", "2026-07-21T21:00:00Z", "2026-07-22T09:00:00Z");

    const row = store.db
      .query(
        "SELECT chat_id, day_key, status, reminder_at, deadline_at, closed_at FROM days WHERE chat_id = ? AND day_key = ?",
      )
      .get("chat-1", "2026-07-21") as {
      chat_id: string;
      day_key: string;
      status: string;
      reminder_at: string;
      deadline_at: string;
      closed_at: string | null;
    };

    expect(row.chat_id).toBe("chat-1");
    expect(row.day_key).toBe("2026-07-21");
    expect(row.status).toBe("open");
    expect(row.reminder_at).toBe("2026-07-21T21:00:00Z");
    expect(row.deadline_at).toBe("2026-07-22T09:00:00Z");
    expect(row.closed_at).toBeNull();

    store.db
      .query(
        "UPDATE days SET status = 'closed', closed_at = datetime('now') WHERE chat_id = ? AND day_key = ?",
      )
      .run("chat-1", "2026-07-21");

    const closed = store.db
      .query(
        "SELECT status, closed_at FROM days WHERE chat_id = ? AND day_key = ?",
      )
      .get("chat-1", "2026-07-21") as { status: string; closed_at: string };
    expect(closed.status).toBe("closed");
    expect(closed.closed_at).toBeTruthy();
  });

  test("rejects status outside open|closed", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    expect(() => {
      store.db
        .query(
          "INSERT INTO days (chat_id, day_key, status) VALUES (?, ?, ?)",
        )
        .run("chat-1", "2026-07-21", "pending");
    }).toThrow();
  });
});

describe("T10.4 — check_ins migration", () => {
  const { freshStore } = useMigratedStore();

  async function seedDay(store: Store): Promise<void> {
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query("INSERT INTO days (chat_id, day_key) VALUES (?, ?)")
      .run("chat-1", "2026-07-21");
  }

  test("creates check_ins table", async () => {
    const store = await freshStore();
    const row = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'check_ins'",
      )
      .get() as { name: string } | null;
    expect(row?.name).toBe("check_ins");
  });

  test("stores sober|minor_slip|major_slip with token-spend flag", async () => {
    const store = await freshStore();
    await seedDay(store);

    store.db
      .query(
        "INSERT INTO check_ins (chat_id, member_id, day_key, status, spent_grace_token) VALUES (?, ?, ?, ?, ?)",
      )
      .run("chat-1", "member-1", "2026-07-21", "minor_slip", 1);

    const row = store.db
      .query(
        "SELECT status, spent_grace_token FROM check_ins WHERE chat_id = ? AND member_id = ? AND day_key = ?",
      )
      .get("chat-1", "member-1", "2026-07-21") as {
      status: string;
      spent_grace_token: number;
    };

    expect(row.status).toBe("minor_slip");
    expect(row.spent_grace_token).toBe(1);

    store.db
      .query(
        "INSERT INTO check_ins (chat_id, member_id, day_key, status) VALUES (?, ?, ?, ?)",
      )
      .run("chat-1", "member-2", "2026-07-21", "sober");
    store.db
      .query(
        "INSERT INTO check_ins (chat_id, member_id, day_key, status) VALUES (?, ?, ?, ?)",
      )
      .run("chat-1", "member-3", "2026-07-21", "major_slip");

    const sober = store.db
      .query(
        "SELECT status, spent_grace_token FROM check_ins WHERE member_id = ?",
      )
      .get("member-2") as { status: string; spent_grace_token: number };
    const major = store.db
      .query(
        "SELECT status, spent_grace_token FROM check_ins WHERE member_id = ?",
      )
      .get("member-3") as { status: string; spent_grace_token: number };

    expect(sober.status).toBe("sober");
    expect(sober.spent_grace_token).toBe(0);
    expect(major.status).toBe("major_slip");
    expect(major.spent_grace_token).toBe(0);
  });

  test("rejects missed/absent and other non-status values", async () => {
    const store = await freshStore();
    await seedDay(store);
    for (const bad of ["missed", "absent", "soberish"]) {
      expect(() => {
        store.db
          .query(
            "INSERT INTO check_ins (chat_id, member_id, day_key, status) VALUES (?, ?, ?, ?)",
          )
          .run("chat-1", "member-1", "2026-07-21", bad);
      }).toThrow();
    }
  });
});

describe("T10.5 — grace_tokens migration", () => {
  const { freshStore } = useMigratedStore();

  test("creates grace_tokens table", async () => {
    const store = await freshStore();
    const row = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'grace_tokens'",
      )
      .get() as { name: string } | null;
    expect(row?.name).toBe("grace_tokens");
  });

  test("stores present/absent (cap 1) per chat member", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    store.db
      .query("INSERT INTO grace_tokens (chat_id, member_id) VALUES (?, ?)")
      .run("chat-1", "member-1");

    const absent = store.db
      .query(
        "SELECT present FROM grace_tokens WHERE chat_id = ? AND member_id = ?",
      )
      .get("chat-1", "member-1") as { present: number };
    expect(absent.present).toBe(0);

    store.db
      .query(
        "UPDATE grace_tokens SET present = 1 WHERE chat_id = ? AND member_id = ?",
      )
      .run("chat-1", "member-1");

    const present = store.db
      .query(
        "SELECT present FROM grace_tokens WHERE chat_id = ? AND member_id = ?",
      )
      .get("chat-1", "member-1") as { present: number };
    expect(present.present).toBe(1);
  });

  test("rejects present outside 0|1 (no stacking)", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-1");
    expect(() => {
      store.db
        .query(
          "INSERT INTO grace_tokens (chat_id, member_id, present) VALUES (?, ?, ?)",
        )
        .run("chat-1", "member-1", 2);
    }).toThrow();
  });
});

describe("T10.6 — fresh DB ledger schema", () => {
  const { freshStore } = useMigratedStore();

  const LEDGER_TABLES = [
    "chats",
    "chat_settings",
    "checklist_members",
    "days",
    "check_ins",
    "grace_tokens",
  ] as const;

  test("migrate fresh DB → Phase 1 ledger tables exist", async () => {
    const store = await freshStore();
    const rows = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = rows.map((r) => r.name);

    for (const table of LEDGER_TABLES) {
      expect(names).toContain(table);
    }
    expect(names).toContain("schema_migrations");
  });

  test("Phase 1 ledger tables themselves carry no Profile/Diary columns", async () => {
    // Memory lives in its own tables (T63 / migration 008), not as
    // columns bolted onto the ledger.
    const store = await freshStore();
    const memoryColumns: string[] = [];
    for (const table of LEDGER_TABLES) {
      const cols = store.db
        .query(`PRAGMA table_info(${JSON.stringify(table)})`)
        .all() as Array<{ name: string }>;
      for (const col of cols) {
        if (/profile|diary|memory/i.test(col.name)) {
          memoryColumns.push(`${table}.${col.name}`);
        }
      }
    }
    expect(memoryColumns).toEqual([]);
  });
});

describe("T63.1/T63.2/T63.3 — memory schema migration 008", () => {
  const { freshStore } = useMigratedStore();

  const MEMORY_TABLES = [
    "member_profiles",
    "chat_profiles",
    "diary_notes",
  ] as const;

  const META_COLUMNS = [
    "body",
    "body_chars",
    "created_at",
    "updated_at",
    "revision",
    "source",
  ] as const;

  test("migrate fresh DB → Member Profile, Chat Profile, Diary notes tables exist", async () => {
    const store = await freshStore();
    const rows = store.db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = rows.map((r) => r.name);
    for (const table of MEMORY_TABLES) {
      expect(names).toContain(table);
    }
  });

  test("metadata columns present on all three memory tables", async () => {
    const store = await freshStore();
    for (const table of MEMORY_TABLES) {
      const cols = store.db
        .query(`PRAGMA table_info(${JSON.stringify(table)})`)
        .all() as Array<{ name: string }>;
      const colNames = cols.map((c) => c.name);
      for (const meta of META_COLUMNS) {
        expect(colNames).toContain(meta);
      }
    }
  });

  test("chat_profiles and diary_notes cascade from chats; day_key is unconstrained", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-mem");

    store.db
      .query(
        "INSERT INTO chat_profiles (chat_id, body, body_chars) VALUES (?, ?, ?)",
      )
      .run("chat-mem", "tone", 4);
    // Diary note for a Day that has no `days` row — must succeed.
    store.db
      .query(
        "INSERT INTO diary_notes (chat_id, day_key, seq, body, body_chars) VALUES (?, ?, ?, ?, ?)",
      )
      .run("chat-mem", "2099-01-01", 1, "note", 4);

    store.db.query("DELETE FROM chats WHERE id = ?").run("chat-mem");
    const chatProfile = store.db
      .query("SELECT 1 AS ok FROM chat_profiles WHERE chat_id = ?")
      .get("chat-mem");
    const diary = store.db
      .query("SELECT 1 AS ok FROM diary_notes WHERE chat_id = ?")
      .get("chat-mem");
    expect(chatProfile).toBeNull();
    expect(diary).toBeNull();
  });

  test("member_profiles is member-keyed and does not cascade from chats", async () => {
    const store = await freshStore();
    store.db.query("INSERT INTO chats (id) VALUES (?)").run("chat-a");
    store.db
      .query(
        "INSERT INTO member_profiles (member_id, body, body_chars) VALUES (?, ?, ?)",
      )
      .run("member-x", "Серёга", 6);
    store.db.query("DELETE FROM chats WHERE id = ?").run("chat-a");
    const row = store.db
      .query("SELECT body FROM member_profiles WHERE member_id = ?")
      .get("member-x") as { body: string } | null;
    expect(row?.body).toBe("Серёга");
  });

  test("migrate() run twice is a no-op", async () => {
    const store = await freshStore();
    const before = store.db
      .query("SELECT COUNT(*) AS n FROM schema_migrations")
      .get() as { n: number };
    migrate(store);
    const after = store.db
      .query("SELECT COUNT(*) AS n FROM schema_migrations")
      .get() as { n: number };
    expect(after.n).toBe(before.n);
  });
});

describe("T74.1 — member identity columns migration 009", () => {
  const { freshStore } = useMigratedStore();

  test("member_profiles has display_name, username, address_form, gender", async () => {
    const store = await freshStore();
    const cols = store.db
      .query(`PRAGMA table_info('member_profiles')`)
      .all() as Array<{ name: string; dflt_value: string | null }>;
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.display_name).toBeDefined();
    expect(byName.username).toBeDefined();
    expect(byName.address_form).toBeDefined();
    expect(byName.gender).toBeDefined();
    expect(byName.gender?.dflt_value).toBe("'unknown'");
  });
});

