/**
 * T67.5 / T67.7 — deterministic save-policy payload checks.
 */
import { describe, expect, test } from "bun:test";
import { SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import { statesLedgerFact } from "./ledgerfact.ts";
import {
  hasLabelProse,
  statesSettingsFact,
  writerPayloadViolatesPolicy,
} from "./memorypolicy.ts";
import { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";

describe("T67.5 — payload check rejects ledger and label prose", () => {
  test("rejects a streak number", () => {
    expect(statesLedgerFact("стрик 12")).toBe(true);
    expect(writerPayloadViolatesPolicy(["стрик 12"])).toBe(true);
  });

  test("rejects a Grace Token state", () => {
    expect(statesLedgerFact("заморозка есть")).toBe(true);
    expect(writerPayloadViolatesPolicy(["заморозка нет"])).toBe(true);
  });

  test("rejects a settings value", () => {
    expect(statesSettingsFact("дедлайн 23:00")).toBe(true);
    expect(writerPayloadViolatesPolicy(["дедлайн 23:00"])).toBe(true);
  });

  test("rejects label-shaped prose", () => {
    expect(hasLabelProse("триггер: конфликты в семье")).toBe(true);
    expect(
      writerPayloadViolatesPolicy(["триггер: конфликты в семье"]),
    ).toBe(true);
  });

  test("allows ordinary prose facts", () => {
    expect(
      writerPayloadViolatesPolicy([
        "Серёга просил звать его Серёга",
        "открыто: спросить у Ани про суд",
      ]),
    ).toBe(false);
  });
});

describe("T67.1–4 / T67.6 — writer prompt carries keep/never + carve-out", () => {
  test("keep lists name Member vs Chat destinations", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("Member Profile");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("Chat Profile");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("бегущие шутки");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("самоназванные триггеры");
  });

  test("never-list names member-reports-on-member and third-party", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain(
      "что один участник сообщает о статусе",
    );
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("вне чата");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("диагнозы");
  });

  test("member intention distinct from Sobri promise", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("намерение");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("обещание Собри");
  });

  test("persistence narration banned; T76 carve-out named", () => {
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("я сохранила");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("## Забыть");
    expect(MEMORY_WRITER_SYSTEM_PROMPT).toContain("forgetQueries");
    expect(SOBRI_PEER_FOUNDATION).toContain("я сохранила");
    expect(SOBRI_PEER_FOUNDATION).toContain("Ок, забыли");
  });
});

describe("T67.7 — no outbound line announces a save", () => {
  test("peer foundation still forbids save narration", () => {
    expect(SOBRI_PEER_FOUNDATION).toMatch(/я сохранила/);
    expect(SOBRI_PEER_FOUNDATION).not.toMatch(/я сохранила это в память/);
  });
});
