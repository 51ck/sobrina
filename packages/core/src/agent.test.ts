import { describe, expect, test } from "bun:test";
import {
  createSobriAgent,
  loadAgentModelId,
  MissingModelEnvError,
} from "./agent.ts";
import { readFileSync } from "node:fs";

describe("T50.2/T50.4 — loadAgentModelId", () => {
  test("reads MODEL_ID", () => {
    expect(loadAgentModelId({ MODEL_ID: "openai/gpt-4o-mini" })).toBe(
      "openai/gpt-4o-mini",
    );
  });

  test("throws MissingModelEnvError when unset or blank", () => {
    expect(() => loadAgentModelId({})).toThrow(MissingModelEnvError);
    expect(() => loadAgentModelId({ MODEL_ID: "  " })).toThrow(
      MissingModelEnvError,
    );
  });
});

describe("T50.3 — createSobriAgent", () => {
  test("constructs without touching the network (model resolution is lazy)", () => {
    // A magic-string model id is only resolved at generate() time —
    // construction itself must never make a network call or require a
    // real provider key.
    const agent = createSobriAgent({ model: "test-provider/test-model" });
    expect(agent.name).toBe("Sobri");
  });

  test("accepts optional instructions and tools (T51/T52 layer these in)", () => {
    const agent = createSobriAgent({
      model: "test-provider/test-model",
      instructions: "be a helpful peer",
      tools: {},
    });
    expect(agent.name).toBe("Sobri");
  });
});

describe("T50.5 — agent module package graph", () => {
  test("agent.ts has no import statement pulling in @sobri/telegram or grammy", () => {
    const source = readFileSync(
      new URL("./agent.ts", import.meta.url),
      "utf8",
    );
    const importLines = source
      .split("\n")
      .filter((line) => /^\s*import\b/.test(line));
    for (const line of importLines) {
      expect(line).not.toMatch(/@sobri\/telegram|["']grammy["']/);
    }
  });
});
