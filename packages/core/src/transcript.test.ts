/**
 * T73.3 — the Session transcript ring and its two writers. See
 * .scratch/phase1-gaps/issues/02-session-transcript-buffer.md,
 * spec/session.md.
 *
 * No live model anywhere: every turn here runs through the `createAgent`
 * seam (T52.5's pattern, same as `packages/telegram/src/inbound.test.ts`'s
 * T72 suite) with a fake {@link SessionTurnAgent}.
 */
import { describe, expect, test } from "bun:test";
import {
  SessionHub,
  SESSION_TRANSCRIPT_MAX_CHARS,
  SESSION_TRANSCRIPT_MAX_ENTRIES,
  type TranscriptEntry,
} from "./session.ts";
import {
  buildReminderTurnInput,
  createMessageTurnRunner,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import { useMigratedStore } from "./test-helpers.ts";

/** No live model: stands in for `createProductionAgentFactory`'s agent. */
const fakeAgent = (text: string) => (): SessionTurnAgent => ({
  async generate() {
    return { text };
  },
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function line(text: string, memberId?: string): TranscriptEntry {
  return {
    role: memberId === undefined ? "sobri" : "member",
    ...(memberId === undefined ? {} : { memberId }),
    text,
    at: Date.now(),
  };
}

describe("T73.1 — transcript ring", () => {
  test("records come back oldest-first with role and memberId intact", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-order");
    hub.appendTranscript("chat-order", line("первый", "m-1"));
    hub.appendTranscript("chat-order", line("ответ"));
    hub.appendTranscript("chat-order", line("второй", "m-2"));

    const records = hub.readTranscript("chat-order");

    // Delete this and the ring could return newest-first, or drop `role` /
    // `memberId` — the Phase 2 memory writer reads the window as a
    // conversation, so order and speaker identity are its only structure.
    expect(records.map((r) => r.text)).toEqual(["первый", "ответ", "второй"]);
    expect(records.map((r) => r.role)).toEqual(["member", "sobri", "member"]);
    expect(records[0]?.memberId).toBe("m-1");
    expect(records[2]?.memberId).toBe("m-2");

    // Delete this and a record with no member could carry
    // `memberId: undefined` as a real key. `TranscriptEntry.memberId` is
    // optional, not nullable: a present-but-undefined key survives
    // `"memberId" in entry` and JSON round-trips as `null`, so the writer
    // would see a nameless member instead of no member at all.
    const sobriLine = records[1];
    expect(sobriLine).toBeDefined();
    expect(Object.hasOwn(sobriLine as TranscriptEntry, "memberId")).toBe(false);
  });

  test("appending past the entry cap evicts oldest first", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-entries");
    const total = SESSION_TRANSCRIPT_MAX_ENTRIES + 5;
    for (let i = 0; i < total; i += 1) {
      hub.appendTranscript("chat-entries", line(`m${i}`, "m-1"));
    }

    const records = hub.readTranscript("chat-entries");

    // Delete this and the window grows without bound — T64 injects it into
    // the prompt, so an unbounded ring is an unbounded prompt.
    expect(records).toHaveLength(SESSION_TRANSCRIPT_MAX_ENTRIES);
    // Delete this and eviction could take from the *newest* end, keeping
    // the stalest lines and dropping what was just said.
    expect(records[0]?.text).toBe("m5");
    expect(records.at(-1)?.text).toBe(`m${total - 1}`);
  });

  test("char cap evicts short records even while under the entry cap", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-chars");
    // 400 chars each: 30 of them blow the char cap (12000 > 8000) while
    // staying under the 40-entry cap, so only the char branch can bite.
    const chunk = "я".repeat(400);
    for (let i = 0; i < 30; i += 1) {
      hub.appendTranscript("chat-chars", line(chunk, "m-1"));
    }

    const records = hub.readTranscript("chat-chars");
    const chars = records.reduce((sum, r) => sum + r.text.length, 0);

    // Delete this and the char cap is unguarded: the entry cap alone lets
    // 40 long messages through, which is the prompt blow-out
    // SESSION_TRANSCRIPT_MAX_CHARS exists to stop.
    expect(chars).toBeLessThanOrEqual(SESSION_TRANSCRIPT_MAX_CHARS);
    expect(records.length).toBeLessThan(30);
    expect(records.length).toBeLessThan(SESSION_TRANSCRIPT_MAX_ENTRIES);
    // Delete this and "evict until it fits" could pass by emptying the ring.
    expect(records.length).toBeGreaterThan(0);
  });

  test("a single record longer than the whole char budget survives alone", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-overlong");
    hub.appendTranscript("chat-overlong", line("короткое", "m-1"));
    const overlong = "ю".repeat(SESSION_TRANSCRIPT_MAX_CHARS + 1000);
    hub.appendTranscript("chat-overlong", line(overlong, "m-2"));

    const records = hub.readTranscript("chat-overlong");

    // Delete this and the `length > 1` guard in `appendTranscript` becomes
    // dead weight a later "simplification" removes — then one over-budget
    // message evicts itself and the window goes empty, so the newest thing
    // said is the one thing the model never sees.
    expect(records).toHaveLength(1);
    expect(records[0]?.text).toBe(overlong);
  });

  test("appendTranscript with no open Session drops the record and starts nothing", () => {
    const hub = new SessionHub();

    expect(() => hub.appendTranscript("chat-none", line("привет", "m-1"))).not.toThrow();

    // Delete this and a stray record could resurrect a closed Session
    // (restarting its idle clock, so the memory writer never runs) or throw
    // out of a turn body that was only trying to log a line.
    expect(hub.size).toBe(0);
    expect(hub.readTranscript("chat-none")).toEqual([]);
  });

  test("appendTranscript does not reset the idle timer", async () => {
    let closed = false;
    const hub = new SessionHub({
      idleTimeoutMs: 30,
      onIdleClose: () => {
        closed = true;
      },
    });
    hub.getOrStart("chat-idle");
    expect(hub.size).toBe(1);

    // 80ms of uninterrupted writes at 10ms spacing — every gap is shorter
    // than the 30ms idle timeout, so a Session that counted writes as
    // activity would still be open at the end of this loop.
    for (let i = 0; i < 8; i += 1) {
      await sleep(10);
      hub.appendTranscript("chat-idle", line(`m${i}`, "m-1"));
    }

    // Delete this and `appendTranscript` may quietly start resetting the
    // idle timer — a chatty group's Session would then never close, so
    // Phase 2's memory writer (which only runs on close) never runs.
    expect(closed).toBe(true);
    expect(hub.size).toBe(0);
  });

  test("readTranscript returns a copy", () => {
    const hub = new SessionHub();
    hub.getOrStart("chat-copy");
    hub.appendTranscript("chat-copy", line("привет", "m-1"));

    const snapshot = hub.readTranscript("chat-copy") as TranscriptEntry[];
    snapshot.push(line("подделка", "m-2"));
    snapshot.length = 0;

    // Delete this and `readTranscript` may hand out the live array — any
    // reader (prompt builder, memory writer) could then edit or truncate
    // the Session's own window by accident.
    expect(hub.readTranscript("chat-copy")).toHaveLength(1);
    expect(hub.readTranscript("chat-copy")[0]?.text).toBe("привет");
  });
});

describe("T73.2 — recording through a turn", () => {
  const { freshStore } = useMigratedStore("transcript");

  test("a message turn records the member line then Sobri's reply", async () => {
    const store = await freshStore();
    const hub = new SessionHub();
    hub.getOrStart("chat-msg");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("держись"),
      recorder: hub,
    });

    await runSessionTurn({ chatId: "chat-msg", memberId: "m-1", text: "тяжело" });

    const records = hub.readTranscript("chat-msg");

    // Delete this and the member's own words could go unrecorded (the
    // window would read as Sobri talking to nobody), or the reply could
    // land before the line it answers.
    expect(records.map((r) => [r.role, r.text])).toEqual([
      ["member", "тяжело"],
      ["sobri", "держись"],
    ]);
    expect(records[0]?.memberId).toBe("m-1");
    // Delete this and Sobri's own line could be tagged with a memberId,
    // making the writer attribute Sobri's words to a person.
    const sobriLine = records[1];
    expect(sobriLine).toBeDefined();
    expect(Object.hasOwn(sobriLine as TranscriptEntry, "memberId")).toBe(false);
  });

  test("a turn from an unnamed member records no memberId key", async () => {
    const store = await freshStore();
    const hub = new SessionHub();
    hub.getOrStart("chat-anon");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("ок"),
      recorder: hub,
    });

    await runSessionTurn({ chatId: "chat-anon", text: "аноним" });

    const records = hub.readTranscript("chat-anon");

    // Delete this and `recordInbound`'s conditional spread can collapse to
    // `memberId: event.memberId` — every unnamed speaker then gets a
    // present-but-undefined member key instead of none.
    const memberLine = records[0];
    expect(memberLine?.role).toBe("member");
    expect(Object.hasOwn(memberLine as TranscriptEntry, "memberId")).toBe(false);
  });

  test("a blank reply records the member line but no Sobri line", async () => {
    const store = await freshStore();
    const hub = new SessionHub();
    hub.getOrStart("chat-silent");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("   \n  "),
      recorder: hub,
    });

    const result = await runSessionTurn({
      chatId: "chat-silent",
      memberId: "m-1",
      text: "просто болтаем",
    });

    const records = hub.readTranscript("chat-silent");

    // Delete this and T72's silence signal becomes a spoken line: the
    // window would claim Sobri answered with an empty message every time
    // the choice was to stay quiet.
    expect(records).toHaveLength(1);
    expect(records[0]?.role).toBe("member");
    expect(result.text.trim()).toBe("");
  });

  test("a reminder turn records Sobri's post, not core's wake instruction", async () => {
    const hub = new SessionHub();
    const wakeInput = buildReminderTurnInput("2026-07-27");

    await runTurn(
      { hub, createAgent: fakeAgent("Отметимся за сегодня?"), recorder: hub },
      { kind: "reminder", chatId: "chat-reminder", text: wakeInput },
    );

    const records = hub.readTranscript("chat-reminder");

    // Delete this and core's own wake string lands in the window as a
    // member line — the memory writer would read "напиши Напоминание" as
    // something a person said and summarise it back as a member request.
    expect(records).toHaveLength(1);
    expect(records[0]?.role).toBe("sobri");
    expect(records[0]?.text).toBe("Отметимся за сегодня?");
    expect(records.some((r) => r.text === wakeInput)).toBe(false);
  });

  test("with no recorder nothing is recorded and the turn still returns", async () => {
    const store = await freshStore();
    const hub = new SessionHub();
    hub.getOrStart("chat-norec");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("ок"),
    });

    const result = await runSessionTurn({
      chatId: "chat-norec",
      memberId: "m-1",
      text: "привет",
    });

    // Delete this and `recorder` could become required in practice — a
    // caller that never asked for transcripts would either start filling
    // some default buffer or throw mid-turn.
    expect(result.text).toBe("ок");
    expect(hub.readTranscript("chat-norec")).toEqual([]);
  });
});

describe("T73.4 — close hand-off", () => {
  const { freshStore } = useMigratedStore("transcript-close");

  test("onIdleClose receives a non-empty snapshot, and the window dies with the Session", async () => {
    const store = await freshStore();
    let resolveClosed!: (snapshot: readonly TranscriptEntry[]) => void;
    const closed = new Promise<readonly TranscriptEntry[]>((resolve) => {
      resolveClosed = resolve;
    });
    const seen: string[] = [];
    const hub = new SessionHub({
      idleTimeoutMs: 20,
      onIdleClose: (chatId, transcript) => {
        seen.push(chatId);
        resolveClosed(transcript);
      },
    });

    hub.getOrStart("chat-close");
    const runSessionTurn = createMessageTurnRunner({
      store,
      model: "test/fake",
      createAgent: fakeAgent("держись"),
      recorder: hub,
    });
    await runSessionTurn({ chatId: "chat-close", memberId: "m-1", text: "тяжело" });

    const snapshot = await closed;

    // Delete this and the hook could be handed nothing (or an already
    // emptied ring): Phase 2's memory writer holds the only copy of the
    // exchange at that moment, so an empty snapshot means the whole
    // conversation is lost with no error anywhere.
    expect(seen).toEqual(["chat-close"]);
    expect(snapshot).toHaveLength(2);
    expect(snapshot.map((r) => r.role)).toEqual(["member", "sobri"]);

    // Delete this and the ring could outlive its Session — a RAM leak per
    // chat, and the next Session would start with the previous one's lines
    // already in it. spec/session.md: the Session is RAM-only and dies.
    expect(hub.size).toBe(0);
    expect(hub.readTranscript("chat-close")).toEqual([]);
    // Restart-equivalent: nothing was persisted, so a fresh hub sees none
    // of it. Delete this and the transcript could quietly gain durability
    // it is not specced (or reviewed) to have.
    expect(new SessionHub().readTranscript("chat-close")).toEqual([]);
  });
});
