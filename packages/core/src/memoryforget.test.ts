/**
 * Forget path (T76). See
 * .scratch/memory/issues/09-forget-path.md, spec/memory.md (Forgetting).
 */
import { describe, expect, test } from "bun:test";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import {
  appendDiaryNote,
  getMemberProfile,
  readDiaryDay,
  writeMemberProfile,
} from "./memory.ts";
import {
  looksLikeForgetArtifact,
  storeHasForgetArtifact,
  stripMatchingProse,
} from "./memoryforget.ts";
import { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";
import {
  applyMemoryWriterEdits,
  rejectWriterEditsIfUnsafe,
  runMemoryWriterPass,
  type CreateMemoryWriter,
  type MemoryWriterEdits,
  type MemoryWriterPassDeps,
} from "./memorywriter.ts";
import type { Store } from "./store.ts";
import { useMigratedStore } from "./test-helpers.ts";
import { VOICING_POLICY } from "./turnpolicy.ts";

describe("T76.1 — writer prompt puts forget above keep", () => {
  test("forget section appears before keep destinations", () => {
    const forgetAt = MEMORY_WRITER_SYSTEM_PROMPT.indexOf("## Забыть");
    const keepAt = MEMORY_WRITER_SYSTEM_PROMPT.indexOf("## Куда писать");
    expect(forgetAt).toBeGreaterThanOrEqual(0);
    expect(keepAt).toBeGreaterThan(forgetAt);
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("forgetQueries");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("важнее любого keep");
  });
});

describe("T76.4 — acknowledgement carve-out", () => {
  test("peer foundation and voicing name «Ок, забыли» without mechanism", () => {
    expect(SOBRI_PEER_FOUNDATION).toContain("Ок, забыли");
    expect(SOBRI_PEER_FOUNDATION).toContain("я сохранила");
    expect(VOICING_POLICY).toContain("Ок, забыли");
    expect(VOICING_POLICY).toContain("Без механизма");
    // Ban wording may name the forbidden phrases; they must not be taught as DO lines.
    expect(VOICING_POLICY).toMatch(/без «удалила из профиля/);
    expect(SOBRI_PEER_FOUNDATION).toMatch(/без «удалила из/);
  });

  test("ordinary save narration stays forbidden", () => {
    expect(SOBRI_PEER_FOUNDATION).toMatch(/я сохранила/);
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("я сохранила");
  });
});

describe("T76.5 — no tombstone of the request", () => {
  test("rejectWriterEditsIfUnsafe blocks forget-artifact prose", () => {
    expect(
      rejectWriterEditsIfUnsafe({
        forgetQueries: [],
        memberEdits: [
          { memberId: "m1", body: "не вспоминать про суд" },
        ],
        chatProfileBody: null,
        diaryNote: null,
      }),
    ).toBe("forget_artifact");
  });

  test("looksLikeForgetArtifact catches forbidden-list shapes", () => {
    expect(looksLikeForgetArtifact("не писать про жену")).toBe(true);
    expect(looksLikeForgetArtifact("Серёга, на ты")).toBe(false);
  });
});

describe("T76.2/T76.3/T76.6 — removal from Profile and older Days", () => {
  const { freshStore } = useMigratedStore("memory-forget");

  function deps(
    store: Store,
    edits: MemoryWriterEdits,
    logs: Record<string, unknown>[] = [],
  ): MemoryWriterPassDeps {
    const createWriter: CreateMemoryWriter = () => ({
      async extract() {
        return edits;
      },
    });
    return {
      store,
      createWriter,
      now: () => new Date("2026-08-05T18:00:00Z"),
      log: (line) => logs.push(line),
    };
  }

  test("forgetQueries strip Member Profile and older Diary notes", async () => {
    const store = await freshStore();
    await writeMemberProfile(
      store,
      "chat-1",
      "member-1",
      "Серёга, на ты\nсуд по правам 14-го\nлюбит баню",
    );
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-07-20",
      "говорил про суд и права",
      { source: "old-sess" },
    );
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-07-20",
      "шутили про баню",
      { source: "old-sess-2" },
    );
    await appendDiaryNote(
      store,
      "chat-1",
      "2026-08-05",
      "сегодня снова про суд",
      { source: "today-sess" },
    );

    const logs: Record<string, unknown>[] = [];
    await runMemoryWriterPass(
      deps(
        store,
        {
          forgetQueries: ["суд"],
          memberEdits: [],
          chatProfileBody: null,
          diaryNote: null,
        },
        logs,
      ),
      {
        chatId: "chat-1",
        source: "sess-forget",
        dayKey: "2026-08-05",
        transcript: [
          {
            role: "member",
            memberId: "member-1",
            text: "забудь про суд",
            at: Date.parse("2026-08-05T17:55:00Z"),
          },
        ],
      },
    );

    const profile = getMemberProfile(store, "member-1");
    expect(profile?.body).toContain("Серёга");
    expect(profile?.body).toContain("баню");
    expect(profile?.body.toLowerCase()).not.toContain("суд");

    const oldDay = readDiaryDay(store, "chat-1", "2026-07-20");
    expect(oldDay.map((n) => n.body)).toEqual(["шутили про баню"]);
    const today = readDiaryDay(store, "chat-1", "2026-08-05");
    expect(today).toEqual([]);

    expect(storeHasForgetArtifact(store, "chat-1", "member-1")).toBe(false);
    expect(
      logs.some((l) => l.event === "memory.forget.applied"),
    ).toBe(true);
  });

  test("forget pass does not append a diary note even if model sends one", async () => {
    const store = await freshStore();
    await writeMemberProfile(store, "chat-1", "member-1", "суд завтра");
    await applyMemoryWriterEdits(
      store,
      "chat-1",
      "2026-08-05",
      "sess-x",
      {
        forgetQueries: ["суд"],
        memberEdits: [],
        chatProfileBody: null,
        diaryNote: "участник просил забыть про суд",
      },
      () => {},
      "member-1",
    );
    expect(readDiaryDay(store, "chat-1", "2026-08-05")).toEqual([]);
    expect(getMemberProfile(store, "member-1")?.body ?? "").toBe("");
  });

  test("stripMatchingProse keeps unrelated lines", () => {
    const next = stripMatchingProse(
      "имя: Серёга\nсуд по правам\nбаня по пятницам",
      ["суд"],
    );
    expect(next).toContain("Серёга");
    expect(next).toContain("баня");
    expect(next).not.toContain("суд");
  });
});
