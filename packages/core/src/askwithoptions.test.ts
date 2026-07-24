import { describe, expect, test } from "bun:test";
import {
  ASK_WITH_OPTIONS_CAPTION_MAX,
  CaptionTooLongError,
  REMINDER_DEFAULT_OPTIONS,
  REMINDER_SLIP_OPTION_ID,
  REMINDER_SOBER_OPTION_ID,
  createAskWithOptions,
} from "./askwithoptions.ts";

describe("T22.2 — createAskWithOptions", () => {
  test("builds a request with defaults for allowSkip/allowReject", () => {
    const request = createAskWithOptions([{ id: "a", label: "A" }]);
    expect(request).toEqual({
      options: [{ id: "a", label: "A" }],
      allowSkip: false,
      allowReject: false,
    });
  });

  test("honors explicit allowSkip / allowReject", () => {
    const request = createAskWithOptions([{ id: "a", label: "A" }], {
      allowSkip: true,
      allowReject: true,
    });
    expect(request.allowSkip).toBe(true);
    expect(request.allowReject).toBe(true);
  });

  test("rejects an over-long label — no silent truncation", () => {
    const tooLong = "x".repeat(ASK_WITH_OPTIONS_CAPTION_MAX + 1);
    expect(() =>
      createAskWithOptions([{ id: "a", label: tooLong }]),
    ).toThrow(CaptionTooLongError);
  });

  test("accepts a label at exactly the caption max", () => {
    const atMax = "x".repeat(ASK_WITH_OPTIONS_CAPTION_MAX);
    expect(() =>
      createAskWithOptions([{ id: "a", label: atMax }]),
    ).not.toThrow();
  });

  test("rejects a multi-option request when any single label is over-long", () => {
    const tooLong = "x".repeat(ASK_WITH_OPTIONS_CAPTION_MAX + 1);
    expect(() =>
      createAskWithOptions([
        { id: "a", label: "fine" },
        { id: "b", label: tooLong },
      ]),
    ).toThrow(CaptionTooLongError);
  });

  test("empty options array is valid (no labels to check)", () => {
    const request = createAskWithOptions([]);
    expect(request.options).toEqual([]);
  });
});

describe("T22.3 — Reminder default labels", () => {
  test("defaults are exported: Красавчик / Оступился", () => {
    expect(REMINDER_DEFAULT_OPTIONS).toEqual([
      { id: REMINDER_SOBER_OPTION_ID, label: "Красавчик" },
      { id: REMINDER_SLIP_OPTION_ID, label: "Оступился" },
    ]);
  });

  test("default labels are within the caption max", () => {
    for (const option of REMINDER_DEFAULT_OPTIONS) {
      expect(option.label.length).toBeLessThanOrEqual(
        ASK_WITH_OPTIONS_CAPTION_MAX,
      );
    }
  });

  test("defaults build successfully through createAskWithOptions", () => {
    expect(() => createAskWithOptions(REMINDER_DEFAULT_OPTIONS)).not.toThrow();
  });
});
