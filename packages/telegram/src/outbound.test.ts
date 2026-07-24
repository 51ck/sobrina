import { describe, expect, test } from "bun:test";
import {
  editMessageText,
  sendMessage,
  TELEGRAM_PARSE_MODE,
  type OutboundSender,
} from "./outbound.ts";

function fakeSender(
  overrides: Partial<OutboundSender> = {},
): OutboundSender & {
  sendCalls: unknown[][];
  editCalls: unknown[][];
} {
  const sendCalls: unknown[][] = [];
  const editCalls: unknown[][] = [];
  return {
    sendCalls,
    editCalls,
    async sendMessage(chatId, text, other) {
      sendCalls.push([chatId, text, other]);
      return { message_id: 1 };
    },
    async editMessageText(chatId, messageId, text, other) {
      editCalls.push([chatId, messageId, text, other]);
      return true;
    },
    ...overrides,
  };
}

describe("T33.1/T33.2 — sendMessage", () => {
  test("locks parse_mode to HTML", async () => {
    const sender = fakeSender();
    await sendMessage(sender, 1, "hi");
    expect(sender.sendCalls[0]?.[2]).toMatchObject({
      parse_mode: TELEGRAM_PARSE_MODE,
    });
  });

  test("escapes HTML special characters, never forwards raw markup", async () => {
    const sender = fakeSender();
    await sendMessage(sender, 1, "<b>hax</b> & <script>");
    expect(sender.sendCalls[0]?.[1]).toBe(
      "&lt;b&gt;hax&lt;/b&gt; &amp; &lt;script&gt;",
    );
  });

  test("merges caller extras alongside the locked parse_mode", async () => {
    const sender = fakeSender();
    await sendMessage(sender, 1, "hi", { reply_markup: { foo: "bar" } });
    expect(sender.sendCalls[0]?.[2]).toMatchObject({
      reply_markup: { foo: "bar" },
      parse_mode: TELEGRAM_PARSE_MODE,
    });
  });
});

describe("T33.3 — plain-text retry once on failure", () => {
  test("first attempt throws -> retries once as plain text, no parse_mode", async () => {
    let calls = 0;
    const sender = fakeSender({
      async sendMessage() {
        calls++;
        if (calls === 1) throw new Error("bad parse");
        return { message_id: 2 };
      },
    });
    const result = await sendMessage(sender, 1, "<b>hi</b>", {
      reply_markup: { foo: "bar" },
    });
    expect(result).toEqual({ message_id: 2 });
    expect(calls).toBe(2);
  });

  test("retry sends the original unescaped text with only caller extras", async () => {
    const seen: unknown[][] = [];
    let calls = 0;
    const sender = fakeSender({
      async sendMessage(chatId, text, other) {
        calls++;
        seen.push([chatId, text, other]);
        if (calls === 1) throw new Error("boom");
        return { message_id: 3 };
      },
    });
    await sendMessage(sender, 1, "<b>hi</b>", { reply_markup: { x: 1 } });
    expect(seen[1]).toEqual([1, "<b>hi</b>", { reply_markup: { x: 1 } }]);
  });

  test("both attempts throw -> second error propagates", async () => {
    const sender = fakeSender({
      async sendMessage() {
        throw new Error("still broken");
      },
    });
    await expect(sendMessage(sender, 1, "hi")).rejects.toThrow(
      "still broken",
    );
  });
});

describe("T33.4 — editMessageText", () => {
  test("locks parse_mode and escapes, mirrors sendMessage", async () => {
    const sender = fakeSender();
    await editMessageText(sender, 1, 99, "<i>x</i>");
    expect(sender.editCalls[0]).toEqual([
      1,
      99,
      "&lt;i&gt;x&lt;/i&gt;",
      { parse_mode: TELEGRAM_PARSE_MODE },
    ]);
  });

  test("retries once plain on failure", async () => {
    let calls = 0;
    const sender = fakeSender({
      async editMessageText() {
        calls++;
        if (calls === 1) throw new Error("bad parse");
        return true;
      },
    });
    await editMessageText(sender, 1, 99, "<i>x</i>");
    expect(calls).toBe(2);
  });
});
