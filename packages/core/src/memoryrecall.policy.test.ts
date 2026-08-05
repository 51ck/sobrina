/**
 * T65.4 / T65.5 / T65.7 — lore pointers, recall policy, empty agent path.
 * Matcher/caps live in memoryrecall.test.ts.
 */
import { describe, expect, test } from "bun:test";
import { setCharacter } from "./character.ts";
import { appendDiaryNote } from "./memory.ts";
import { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";
import { SessionHub } from "./session.ts";
import {
  buildTurnInstructions,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { createSobriTools } from "./tools.ts";
import {
  buildTurnPolicy,
  RECALL_POLICY,
} from "./turnpolicy.ts";
import { toolCtx, useMigratedStore } from "./test-helpers.ts";

describe("T65.4 — lore-pointer section in writer prompt", () => {
  test("writer must maintain ## указатели with first-mention dates", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("## указатели");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("recall");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toMatch(/с 20\d{2}-\d{2}/);
  });
});

describe("T65.5 — recall-trigger policy on conversational turns", () => {
  const { freshStore } = useMigratedStore("recall-policy-inject");

  test("RECALL_POLICY forces tool before words, forbids inventing", () => {
    expect(RECALL_POLICY).toContain("сначала вызови recall-diary");
    expect(RECALL_POLICY).toContain("не выдумывай воспоминание");
    expect(RECALL_POLICY).toContain("## указатели");
  });

  test("on message/callback only — not reminder/deadline", () => {
    expect(buildTurnPolicy("message")).toContain(RECALL_POLICY);
    expect(buildTurnPolicy("callback")).toContain(RECALL_POLICY);
    expect(buildTurnPolicy("reminder")).not.toContain(RECALL_POLICY);
    expect(buildTurnPolicy("deadline")).not.toContain(RECALL_POLICY);
  });

  test("injected into conversational turn instructions", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "hestia");
    const instructions = buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-1",
      memberId: "m1",
      text: "помнишь про суд?",
    });
    expect(instructions).toContain(RECALL_POLICY);
  });
});

describe("T65.7 — empty recall path does not invent", () => {
  const { freshStore } = useMigratedStore("recall-empty-path");

  test("tool empty + agent path reports plainly without inventing", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-03-01", "говорили про ремонт");

    const tools = createSobriTools(store, { chatId: "chat-1", kind: "message" });
    const recalled = await tools.recallDiary!.execute!(
      { query: "космонавт" },
      toolCtx,
    );
    expect(recalled).toEqual({ notes: [], empty: true });

    /** Policy-faithful fake: empty recall → plain «не помню», no invention. */
    const agent: SessionTurnAgent = {
      async generate() {
        return { text: "Не помню такого — в дневнике пусто по этому." };
      },
    };

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => agent },
      {
        kind: "message",
        chatId: "chat-1",
        memberId: "m1",
        text: "помнишь, я про космонавта рассказывал?",
      },
    );

    const lower = result.text.toLowerCase();
    expect(lower).toMatch(/не помн|пусто/);
    expect(lower).not.toMatch(/космонавт.*говорил|ты рассказывал про космонавт/);
  });
});
