/**
 * Phase 1 memory stub (T59). See
 * .scratch/agent/issues/10-phase-1-memory-stub.md, spec/memory.md,
 * ADR 0003, architecture.md (Profile/Diary Phase 2).
 *
 * Phase 1 ships no Profile/Diary at all — no tables, no write/recall
 * tools, no injected fields, no "saved to memory" narration. Every
 * piece of that is already true by construction elsewhere (core T20's
 * idle-close hook defaults no-op; T24 never registered a memory tool;
 * T51's persona line forbids persistence narration); this file is the
 * one place that locks all of it together as a Phase 1 contract, so a
 * later Phase 2 change (agent T62/T63) has to touch a test here rather
 * than silently drift the guarantee.
 */
import { describe, expect, test } from "bun:test";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import { buildTurnContext } from "./turnpolicy.ts";
import { SessionHub } from "./session.ts";
import { createSobriTools } from "./tools.ts";
import { useMigratedStore } from "./test-helpers.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("T59.2 / T65.3 — tool registry: recall read, no memory write", () => {
  const { freshStore } = useMigratedStore("memorystub");

  test("conversational register has recall-diary; still no Profile/Diary write", async () => {
    const store = await freshStore();
    const tools = createSobriTools(store, { chatId: "chat-1", kind: "message" });
    const ids = Object.values(tools).map((tool) => tool.id);

    // T65 — read-only recall. Mid-Session writes still forbidden (T66).
    expect(ids).toContain("recall-diary");
    for (const id of ids) {
      expect(id.toLowerCase()).not.toMatch(/profile|writer|append|write-/);
    }
    // Locked surface — Phase 2 recall must stay intentional in this list.
    expect(ids.sort()).toEqual(
      [
        "ask-with-options",
        "correct-check-in",
        "day-summary-facts",
        "full-stats",
        "get-settings",
        "join-checklist",
        "leave-checklist",
        "recall-diary",
        "record-check-in",
        "remove-from-checklist",
        "resolve-day",
        "update-settings",
      ].sort(),
    );
  });
});

describe("T59.1 — turn context injects no memory fields", () => {
  test("buildTurnContext output has no Profile/Diary trace", () => {
    const context = buildTurnContext({
      chatId: "chat-1",
      memberId: "member-1",
      todayKey: "2026-03-02",
      timezone: "Europe/Moscow",
    });
    expect(context.toLowerCase()).not.toMatch(/profile|profil|diary|дневник/);
  });
});

describe("T59.3 — prompt forbids persistence narration", () => {
  test("the peer foundation still names «я сохранила» as forbidden", () => {
    expect(SOBRI_PEER_FOUNDATION).toContain("я сохранила");
  });
});

describe("T59 — idle-close memory-refactor hook is a no-op by default", () => {
  test("a Session with no onIdleClose configured closes cleanly on idle", async () => {
    const hub = new SessionHub({ idleTimeoutMs: 20 });

    hub.getOrStart("chat-1");
    expect(hub.size).toBe(1);

    await sleep(50);
    expect(hub.size).toBe(0);
  });
});
