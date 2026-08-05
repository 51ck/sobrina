/**
 * T77.1 — counter() JSON-line helper.
 * Seam: `counter` + `setCounterEmitForTests`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { counter, setCounterEmitForTests } from "./counter.ts";

afterEach(() => {
  setCounterEmitForTests(null);
});

describe("T77.1 — counter(name, fields)", () => {
  test("emits one JSON-line shaped record with counter name", () => {
    const lines: Record<string, unknown>[] = [];
    setCounterEmitForTests((line) => {
      lines.push(line);
    });

    counter("memory.writer", { outcome: "ok", latency_ms: 12 });

    expect(lines).toEqual([
      { counter: "memory.writer", outcome: "ok", latency_ms: 12 },
    ]);
  });

  test("omits undefined fields; keeps null and zero", () => {
    const lines: Record<string, unknown>[] = [];
    setCounterEmitForTests((line) => {
      lines.push(line);
    });

    counter("memory.recall", {
      empty: 0,
      result_count: 0,
      cached_prompt_tokens: null,
      skipped: undefined,
    });

    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      counter: "memory.recall",
      empty: 0,
      result_count: 0,
      cached_prompt_tokens: null,
    });
    expect("skipped" in lines[0]!).toBe(false);
  });

  test("default sink writes JSON.stringify to console.log", () => {
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      counter("memory.cap", { chars: 10, over_cap: 0 });
    } finally {
      console.log = original;
    }
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!)).toEqual({
      counter: "memory.cap",
      chars: 10,
      over_cap: 0,
    });
  });
});
