/**
 * Shared test fixtures for `@sobri/telegram` tests. Not a `.test.ts`
 * file on purpose — `bun test` only collects files matching that
 * suffix, so this module exports helpers without becoming a test
 * suite of its own.
 *
 * Extracted from copy-pasted `useMigratedStore`/`fakeSender` blocks
 * that had drifted into 7 and 3 test files respectively (code-review
 * finding on the T35-T40 batch).
 */
import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openStore, type Store } from "@sobri/core";
import type { OutboundSender } from "./outbound.ts";
import type { KeyboardSender } from "./askwithoptions.ts";

/** Temp-SQLite-per-test harness, auto-cleaned in `afterEach`. `prefix` just makes the tmp dir name traceable to its suite. */
export function useMigratedStore(prefix: string) {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), `sobri-telegram-${prefix}-`));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

/**
 * Minimal `OutboundSender & KeyboardSender` fake that just records
 * `sendMessage` calls and always succeeds. For tests exercising the
 * fallback/retry path itself (see `outbound.test.ts`/
 * `reminderchrome.test.ts`), build a bespoke fake instead — this one
 * always succeeds on purpose and isn't meant to simulate failure.
 */
export function fakeSender(
  messageId = 1,
): OutboundSender & KeyboardSender & { sent: unknown[][] } {
  const sent: unknown[][] = [];
  return {
    sent,
    async sendMessage(chatId, text, other) {
      sent.push([chatId, text, other]);
      return { message_id: messageId };
    },
    async editMessageText() {
      return true;
    },
    async editMessageReplyMarkup() {
      return true;
    },
  };
}
