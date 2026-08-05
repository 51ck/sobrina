# T66 — Memory writer pass

Status: resolved

**Problem:** If the replying persona also does extraction, it saves too much, saves its own guesses, and pays for the analysis before the human gets an answer. Extraction runs as a **separate pass** — own prompt, structured output, low temperature — after the reply, on Session close ([ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md)). This is the **sole** automatic write path ([session.md](../../../spec/session.md)).

Three failure modes this ticket must not ship with:

1. **Drift.** With a ~7 minute idle timeout a live group closes 10–20 Sessions a Day. Asking each close to produce "one Diary entry for the Day" reruns the morning's material through ten-plus paraphrases by a model that never saw the morning. The writer therefore **appends** a note and never rewrites an existing one ([ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md)).
2. **Running outside every lock.** `closeIdle` deletes the Session entry before awaiting the hook (`session.ts:126-129`), and a message arriving during the writer's model call creates a fresh entry and queue at `session.ts:84`. Use T63's `withChatMemoryLock`, not the Session mutex.
3. **Writing noise, daily.** A Reminder wake with no replies still opens and idle-closes a Session; a writer run on a transcript containing only Sobri's own Reminder will dutifully record «Собри напомнила про отметку» forever, and that noise then feeds the digest and recall.

**Done when:** The Session `onIdleClose` hook (core T20, no-op in Phase 1, never supplied by production — `main.ts:74`) runs a writer that receives the recent exchange, the speaker's Member Profile, the Chat Profile, and **today's Diary notes** — not the whole chat, not older days — and returns structured edits: zero or more Profile edits (member and/or chat) and at most one appended Diary note. Zero edits is the normal, un-penalized outcome and should be the majority case. Output is schema-validated; malformed output is dropped and logged, never partially applied, and a schema failure gets exactly one repair retry with the error appended before giving up. A schema-valid but **policy-violating** payload (T67) is rejected as a unit — never field-by-field, or a Profile edit lands with its matching note discarded. All edits from one pass apply in a single transaction.

The writer uses its own system prompt — terse archivist, not Sobri's voice — at low temperature through the same provider config. It writes about Sobri in the **third person and gender-neutral** («открыто: спросить у Ани», never «я обещала»), or the next Character face voices the wrong ending; the writer's output is never displayed, so this ships broken without anyone noticing. The agent factory is **injected** the way `RunTurnDeps.createAgent` already is at `sessionturn.ts:86`, so every test below runs with no network.

The pass is async and never blocks a reply; writer failure never fails the Session close, but it must **log** — `scheduleIdleClose`'s `.catch(() => {})` at `session.ts:117-122` currently swallows it into silence. It is **skipped entirely** — no model call — when the burst contained no member speech, and rate-capped per chat per rolling day so a pathological chat cannot loop it. On SIGTERM the process stops accepting inbound, force-closes open Sessions and awaits pending writers under a bounded timeout; `main.ts:98-110` has no signal handler today, so a deploy currently drops every pending write and the transcript with it.

**Cap enforcement is deferred to T68** — this ticket may persist over-budget text until T68 lands; document the gap in code, do not pretend caps are done here.

**Depends on:** T63, T74, T67 (policy content, ships together); phase1-gaps T73 (transcript); core T20 (`onIdleClose`), agent T50 (Mastra bootstrap)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Memory writer), [spec/session.md](../../../spec/session.md), [ADR 0004](../../../docs/adr/0004-agentic-session-vs-day.md), [ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md)

**Out of scope:** A writer call per inbound message (rejected — cost); mid-Session memory write tools; a second model provider; user-facing narration of what was saved; the keep/never policy itself (T67); what may be voiced (T75); hard cap enforcement (T68); forget handling (T76)

**Tasks:**

- [x] **T66.1** Writer system prompt: terse archivist, third-person and gender-neutral about Sobri, prose not `ключ: значение`
- [x] **T66.2** Structured edit schema — Profile edits (member and chat) + at most one appended Diary note; validation; whole-payload rejection on policy violation; one transaction
- [x] **T66.3** Injectable writer factory (`createWriter`), mirroring `RunTurnDeps.createAgent`
- [x] **T66.4** Wire to `onIdleClose`; async, non-blocking, failure-isolated **and logged**; sole automatic write path
- [x] **T66.5** Bounded input window: recent exchange + speaker's Member Profile + Chat Profile + today's notes only
- [x] **T66.6** Serialize through T63's `withChatMemoryLock`; idempotent by `source` so a retry replaces its own note
- [x] **T66.7** Skip when the burst held no member speech; per-chat rate cap per rolling day
- [x] **T66.8** One schema-repair retry, then give up and log
- [x] **T66.9** SIGTERM: stop inbound, force-close Sessions, await pending writers under a bounded timeout
- [x] **T66.10** Tests (fake writer, no network): zero-edit burst writes nothing; malformed output applied nowhere; policy-violating payload rejected whole; writer error still closes the Session and logs; input never includes the full history or older days; an appended note leaves earlier notes byte-identical; a retry does not duplicate; a turn arriving mid-writer does not lose the append; no mid-Session write tool registered; writer output contains no first-person Sobri reference

## Implementation notes

- `packages/core/src/memorywriterprompt.ts` — archivist system prompt (ships with T67 keep/never).
- `packages/core/src/memorywriter.ts` — schema (`memoryWriterEditsSchema`), injectable `createWriter`, `runMemoryWriterPass` / `scheduleMemoryWriterPass`, `createMemoryWriterIdleClose`, production factory via Mastra structured output at low temperature. Cap gap documented in module header (T68).
- `packages/core/src/session.ts` — `SessionCloseMeta.source` (`sess:chatId:startedAt`), `forceCloseAll`, idle-close failures logged.
- `packages/telegram/src/main.ts` — wires writer on `SessionHub`; SIGTERM force-closes Sessions and awaits pending writers inside the existing drain race.
- Tests: `memorywriter.test.ts` (fake extract, no network).
