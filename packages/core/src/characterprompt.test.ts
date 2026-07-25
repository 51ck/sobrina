import { describe, expect, test } from "bun:test";
import { buildBaseInstructions, SOBRI_PEER_FOUNDATION } from "./characterprompt.ts";
import { createSobriAgent } from "./agent.ts";

describe("T51.1 — SOBRI_PEER_FOUNDATION", () => {
  test("non-empty, Russian, mentions the peer foundation", () => {
    expect(SOBRI_PEER_FOUNDATION.length).toBeGreaterThan(0);
    expect(SOBRI_PEER_FOUNDATION).toContain("Собри");
  });

  test("T51.2 — encodes authority: tools win over guesses", () => {
    expect(SOBRI_PEER_FOUNDATION).toContain("побеждает инструмент");
  });

  test("T51.3 — shared voice: peer not therapist; no Antistreak spotlight", () => {
    expect(SOBRI_PEER_FOUNDATION.toLowerCase()).toContain("не терапевт");
    expect(SOBRI_PEER_FOUNDATION).toContain("Антистрик");
  });

  test("T51.4 — boundaries: no persistence narration, no kinship claim, no shame in Summary", () => {
    expect(SOBRI_PEER_FOUNDATION).toContain("я сохранила");
    expect(SOBRI_PEER_FOUNDATION).toContain("брат/сестра");
    expect(SOBRI_PEER_FOUNDATION.toLowerCase()).toContain("стыдить");
  });
});

describe("T51.5 — instructions load into the agent factory", () => {
  test("createSobriAgent accepts buildBaseInstructions() without throwing", () => {
    const agent = createSobriAgent({
      model: "test-provider/test-model",
      instructions: buildBaseInstructions(),
    });
    expect(agent.name).toBe("Sobri");
  });
});
