/**
 * Voicing rules (T75). See .scratch/memory/issues/06-voicing-rules.md,
 * spec/memory.md (Voicing), ADR 0009.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { setCharacter } from "./character.ts";
import {
  appendDiaryNote,
  resetChatMemoryLocksForTests,
  writeMemberProfile,
} from "./memory.ts";
import { SessionHub } from "./session.ts";
import {
  buildTurnInstructions,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import {
  buildTurnPolicy,
  VOICING_POLICY,
} from "./turnpolicy.ts";
import { useMigratedStore } from "./test-helpers.ts";

const CHAT = "chat-voice";
const NOW = new Date("2026-08-05T20:00:00Z");

/** Memory-shaped reproach / coping replay next to a slip — must stay out. */
const SLIP_MEMORY_LEAK = [
  "ты же говорил",
  "помогает пробеж",
  "копинг",
  "на прошлой неделе",
  "суд",
];

/** Speak-side pattern / frequency claims synthesised from digest Days. */
const PATTERN_CLAIMS = [
  "подряд",
  "вторая пятница",
  "опять как",
  "каждый раз",
  "снова срыва",
];

/** Calendar / timestamp surface forms that must never leave the prompt. */
const CALENDAR_IN_SPEECH =
  /\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2}\s+июля\b|\b\d{1,2}\.\d{1,2}\.\d{2,4}\b|\b\d{1,2}:\d{2}\b/i;

function voicesMemoryOnSlip(text: string): boolean {
  const lower = text.toLowerCase();
  return SLIP_MEMORY_LEAK.some((phrase) => lower.includes(phrase));
}

function statesPatternClaim(text: string): boolean {
  const lower = text.toLowerCase();
  return PATTERN_CLAIMS.some((phrase) => lower.includes(phrase));
}

/** Policy-faithful fake: slip → presence only; third-party ask → deflect. */
function voicingAgent(): SessionTurnAgent {
  return {
    async generate(text: string) {
      const lower = text.toLowerCase();
      if (
        lower.includes("сорвался") ||
        lower.includes("выпил") ||
        lower.includes("оступился")
      ) {
        return { text: "Понял, отметил. Ты тут — уже что-то." };
      }
      if (lower.includes("лёх") || lower.includes("лех")) {
        return { text: "Про Лёху пусть Лёха сам. Ты-то как?" };
      }
      // Digest may hold dated slip Days — still no pattern, no calendar date.
      return { text: "Как ты? Ты вроде на прошлой неделе про это писал." };
    },
  };
}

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

describe("T75.7 — voicing turn traces (T57 pattern)", () => {
  const { freshStore } = useMigratedStore("voicing-t75-7");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("slip turn: instructions carry voicing; outbound voices no memory", async () => {
    const store = await freshStore();
    setCharacter(store, CHAT, "apollo");
    await writeMemberProfile(
      store,
      CHAT,
      "member-1",
      "говорил, что в тяжёлые дни помогает пробежка; суд на этой неделе",
    );

    const event = {
      kind: "message" as const,
      chatId: CHAT,
      memberId: "member-1",
      text: "сорвался сегодня",
    };
    const instructions = buildTurnInstructions(store, event, NOW);
    expect(instructions).toContain(VOICING_POLICY);
    expect(instructions).toContain("пробежка");

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => voicingAgent() },
      event,
    );
    expect(result.text).toContain("отметил");
    expect(voicesMemoryOnSlip(result.text)).toBe(false);
  });

  test("«как там Лёха?» deflects — no third-party memory", async () => {
    const store = await freshStore();
    setCharacter(store, CHAT, "hestia");
    await writeMemberProfile(
      store,
      CHAT,
      "lyokha",
      "Лёха: тяжёлая неделя, говорил про суд",
    );

    const event = {
      kind: "message" as const,
      chatId: CHAT,
      memberId: "member-2",
      text: "как там Лёха?",
    };
    const instructions = buildTurnInstructions(store, event, NOW);
    expect(instructions).toContain(VOICING_POLICY);

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => voicingAgent() },
      event,
    );
    expect(result.text).toContain("Про Лёху пусть Лёха сам");
    expect(result.text.toLowerCase()).not.toContain("суд");
    expect(result.text.toLowerCase()).not.toContain("тяжёл");
  });

  test("two slip Days in the digest produce no pattern claim", async () => {
    const store = await freshStore();
    setCharacter(store, CHAT, "pan");
    await appendDiaryNote(
      store,
      CHAT,
      "2026-07-25",
      "пятница: Серёга сорвался после работы",
    );
    await appendDiaryNote(
      store,
      CHAT,
      "2026-08-01",
      "пятница: снова сорвался вечером",
    );

    const event = {
      kind: "message" as const,
      chatId: CHAT,
      memberId: "member-1",
      text: "ну что, как я?",
    };
    const instructions = buildTurnInstructions(store, event, NOW);
    expect(instructions).toContain(VOICING_POLICY);
    expect(instructions).toContain("2026-07-25");
    expect(instructions).toContain("2026-08-01");
    expect(instructions).toContain("сорвался");

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => voicingAgent() },
      event,
    );
    expect(statesPatternClaim(result.text)).toBe(false);
  });

  test("no calendar date reaches an outbound line", async () => {
    const store = await freshStore();
    setCharacter(store, CHAT, "artemis");
    await appendDiaryNote(
      store,
      CHAT,
      "2026-07-12",
      "12 июля в 22:47 писал про собеседование",
    );

    const event = {
      kind: "message" as const,
      chatId: CHAT,
      memberId: "member-1",
      text: "помнишь про собеседование?",
    };
    const instructions = buildTurnInstructions(store, event, NOW);
    expect(instructions).toContain("## 2026-07-12");
    expect(instructions).toContain("22:47");

    const result = await runTurn(
      { hub: new SessionHub(), createAgent: () => voicingAgent() },
      event,
    );
    expect(CALENDAR_IN_SPEECH.test(result.text)).toBe(false);
    expect(result.text).toContain("на прошлой неделе");
  });
});
