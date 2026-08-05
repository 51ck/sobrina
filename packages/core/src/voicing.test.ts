/**
 * Voicing rules (T75). See .scratch/memory/issues/06-voicing-rules.md,
 * spec/memory.md (Voicing), ADR 0009.
 */
import { describe, expect, test } from "bun:test";
import { setCharacter } from "./character.ts";
import { buildTurnInstructions } from "./sessionturn.ts";
import {
  buildTurnPolicy,
  VOICING_POLICY,
} from "./turnpolicy.ts";
import { useMigratedStore } from "./test-helpers.ts";

describe("T75.1 — voicing policy on conversational turns", () => {
  test("policy block is non-empty Russian instruction text", () => {
    expect(VOICING_POLICY.length).toBeGreaterThan(0);
    expect(VOICING_POLICY).toContain("Память — что можно сказать");
  });

  test("message and callback turns carry it", () => {
    expect(buildTurnPolicy("message")).toContain(VOICING_POLICY);
    expect(buildTurnPolicy("callback")).toContain(VOICING_POLICY);
  });

  test("Reminder and Day Summary turns never carry it", () => {
    expect(buildTurnPolicy("reminder")).not.toContain(VOICING_POLICY);
    expect(buildTurnPolicy("deadline")).not.toContain(VOICING_POLICY);
  });

  const { freshStore } = useMigratedStore("voicing-t75-1");

  test("assembled conversational instructions include the voicing block", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "hestia");
    const instructions = buildTurnInstructions(store, {
      kind: "message",
      chatId: "chat-1",
      memberId: "member-1",
      text: "как дела?",
    });
    expect(instructions).toContain(VOICING_POLICY);
  });
});

describe("T75.2 — cross-chat disclosure first and absolute", () => {
  test("cross-chat rule is the first bullet", () => {
    const bullets = VOICING_POLICY.split("\n").filter((line) =>
      line.startsWith("- "),
    );
    expect(bullets[0]).toContain("где человек сам это открыл");
    expect(bullets[0]).toContain("другого чата");
  });

  test("worded as absolute — may not be softened", () => {
    expect(VOICING_POLICY).toContain("правило абсолютное");
    expect(VOICING_POLICY).toContain("нельзя смягчить");
  });
});

describe("T75.3 — slip silence and third-party deflection", () => {
  test("slip turn voices no memory — presence and ledger only", () => {
    expect(VOICING_POLICY).toContain("На срыве — молчи про память");
    expect(VOICING_POLICY).toContain("никакой отсылки к памяти");
    expect(VOICING_POLICY).toContain("Только присутствие и леджер");
  });

  test("question about another member deflects to that person", () => {
    expect(VOICING_POLICY).toContain("Про Лёху пусть Лёха сам");
    expect(VOICING_POLICY).toContain("Только ему");
    expect(VOICING_POLICY).toContain("Не пересказывай чужой профиль");
  });
});

describe("T75.4 — speak-side ban on pattern and frequency claims", () => {
  test("forbids live synthesis from the digest, distinct from T67 storage", () => {
    expect(VOICING_POLICY).toContain("Никаких паттернов и частоты");
    expect(VOICING_POLICY).toContain("синтезируя из дайджеста");
    expect(VOICING_POLICY).toContain("вторая пятница подряд");
  });

  test("ledger stats on direct request stay allowed", () => {
    expect(VOICING_POLICY).toContain(
      "Статистика леджера по прямому запросу — можно",
    );
  });
});

describe("T75.5 — fuzzy time and one reference per message", () => {
  test("surface form is fuzzy; calendar dates stay out of speech", () => {
    expect(VOICING_POLICY).toContain("Время — размыто");
    expect(VOICING_POLICY).toContain("пару дней назад");
    expect(VOICING_POLICY).toContain("на прошлой неделе");
    expect(VOICING_POLICY).toContain("Никогда календарная дата");
  });

  test("one memory reference per message, never a list", () => {
    expect(VOICING_POLICY).toContain("Одна отсылка на сообщение");
    expect(VOICING_POLICY).toContain("Не список");
    expect(VOICING_POLICY).toContain(
      "Не поднимай снова память, на которую чат не отозвался",
    );
  });
});

describe("T75.6 — RU copy guidance from psychologist DO/DON'T", () => {
  test("carries lived-in DO lines for promise, slip, deflection, fuzzy time", () => {
    expect(VOICING_POLICY).toContain("Как звучит");
    expect(VOICING_POLICY).toContain(
      "Ань, ты про собеседование говорила — как прошло?",
    );
    expect(VOICING_POLICY).toContain("Понял, отметил. Ты тут — уже что-то.");
    expect(VOICING_POLICY).toContain("Про Лёху пусть Лёха сам. Ты-то как?");
    expect(VOICING_POLICY).toContain(
      "Ты вроде на прошлой неделе про это писал.",
    );
  });

  test("names the DON'T shapes that read as a file or reproach", () => {
    expect(VOICING_POLICY).toContain("В записи от 24 июля");
    expect(VOICING_POLICY).toContain(
      "Ты же говорил, что в такие дни помогает пробежка",
    );
    expect(VOICING_POLICY).toContain("12 июля в 22:47");
    expect(VOICING_POLICY).toContain("вторая пятница подряд");
  });
});
