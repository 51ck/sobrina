/**
 * T78 — poll-loop concurrency guard. See
 * .scratch/phase1-gaps/issues/03-poll-loop-head-of-line-blocking.md.
 *
 * `main.ts` swapped `bot.start()` for `@grammyjs/runner`'s `run()` and put
 * `sequentialize` keyed by chat id in front of every handler. Those two
 * changes pull against each other, and both halves of the tension need a
 * test or the next edit silently loses one:
 *
 *   1. **Across chats** — a slow turn in chat A must not delay chat B.
 *      `bot.start()` awaited each update before fetching the next, so since
 *      T72 (a model round-trip inside the handler) one member's message
 *      stalled every chat the bot serves.
 *   2. **Within one chat** — two messages must still be handled in arrival
 *      order. `SessionHub`'s mutex and inbound.test.ts's T72 ordering test
 *      both assume it, and dropping `sequentialize` — the obvious "just
 *      make it concurrent" simplification — breaks exactly this.
 *
 * `main()` itself is not testable offline (bot token, network, live model),
 * so these tests rebuild the one thing it is worth asserting about: a `Bot`
 * with the same first middleware, driven through `bot.handleUpdate` — the
 * per-update entry point the runner calls — with a handler whose duration
 * the test controls. `botInfo` is supplied to the constructor so grammy
 * skips its `getMe` call and nothing touches the network.
 */
import { describe, expect, test } from "bun:test";
import { Bot, type Context } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { sequentialize } from "@grammyjs/runner";

/** Supplying this to `new Bot` is what makes `handleUpdate` work with no `getMe`. */
const OFFLINE_BOT_INFO: UserFromGetMe = {
  id: 424242,
  is_bot: true,
  first_name: "sobri-test",
  username: "sobri_test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

/**
 * Same middleware line as main.ts:84. Kept as one helper so a change to the
 * constraint function in production has an obvious counterpart here.
 */
function offlineBot(): Bot {
  const bot = new Bot("424242:OFFLINE-TEST-TOKEN", {
    botInfo: OFFLINE_BOT_INFO,
  });
  bot.use(sequentialize((ctx: Context) => ctx.chat?.id.toString()));
  return bot;
}

/** A raw Telegram update, not inbound.ts's normalized event — grammy parses this one. */
function messageUpdate(
  updateId: number,
  chatId: number,
  text: string,
): Update {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: 1_700_000_000,
      chat: { id: chatId, type: "supergroup", title: "test chat" },
      from: { id: 7, is_bot: false, first_name: "tester" },
      text,
    },
  };
}

/**
 * A bare `await` on a head-of-line-blocked update would hang CI forever
 * instead of failing it; racing a rejecting timer turns the regression into
 * a red test. Same pattern as inbound.test.ts's T72 suite.
 */
function withDeadline<T>(work: Promise<T>, ms = 1000): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`update did not settle within ${ms}ms`)),
      ms,
    );
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("T78 — updates run concurrently across chats", () => {
  test("a blocked turn in one chat does not delay another chat's turn", async () => {
    const bot = offlineBot();
    const log: string[] = [];
    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    bot.on("message", async (ctx) => {
      if (ctx.chat.id === -100_001) {
        log.push("start-A");
        // Stands in for T72's model round-trip: unbounded from the poll
        // loop's point of view, which is what made this a real outage.
        await gateA;
        log.push("end-A");
      } else {
        log.push("start-B");
        log.push("end-B");
      }
    });

    // Deliberately NOT awaited: this is precisely what `bot.start()` did
    // await, and that await was the bug.
    const chatA = bot.handleUpdate(messageUpdate(1, -100_001, "slow"));
    const chatB = bot.handleUpdate(messageUpdate(2, -100_002, "fast"));

    // B must settle while A is still parked on its gate. If a future change
    // sequentializes globally (or drops the runner), B waits on A and this
    // rejects on the deadline instead of hanging the suite. Asserted as
    // membership rather than an exact array: the property is "B finished
    // before A did", not the microtask interleaving of the two starts.
    await withDeadline(chatB);
    expect(log).toContain("start-A");
    expect(log).toContain("end-B");
    expect(log).not.toContain("end-A");

    releaseA();
    await withDeadline(chatA);
    expect(log.at(-1)).toBe("end-A");
    expect(log.length).toBe(4);
  });
});

describe("T78 — updates stay in arrival order within one chat", () => {
  test("second message waits for the first, and runs in arrival order", async () => {
    const bot = offlineBot();
    const log: string[] = [];

    bot.on("message", async (ctx) => {
      const text = ctx.message.text ?? "";
      log.push(`start-${text}`);
      // The first message is the slow one on purpose: with a naive
      // concurrent sink the second would start (and likely finish) during
      // this sleep, so a lost `sequentialize` fails loudly rather than
      // passing by scheduling luck.
      if (text === "first") await sleep(50);
      log.push(`end-${text}`);
    });

    const first = bot.handleUpdate(messageUpdate(3, -100_003, "first"));
    const second = bot.handleUpdate(messageUpdate(4, -100_003, "second"));

    await withDeadline(Promise.all([first, second]));

    // Both ran, neither interleaved, and the order matches arrival order —
    // the guarantee SessionHub's mutex and inbound.ts's T72 path assume.
    expect(log).toEqual([
      "start-first",
      "end-first",
      "start-second",
      "end-second",
    ]);
  });
});
