# Engineering review — memory board T63–T69

Reviewer: staff eng (production LLM agent systems). Scope: `.scratch/memory/spec.md` + T63–T69, checked against the code that actually exists on `master` as of `4566739`.

All file references are `path:line` against the tree I read. Nothing in this document was inferred from the prose alone; where a ticket assumes code that is not there, I say so.

---

## Top 5 findings

1. **The writer's input does not exist.** There is no conversation transcript anywhere in this repo. `SessionHub` stores identity, a mutex and an idle timer only (`packages/core/src/session.ts:33-51`, and its own doc comment at `:21-24` admits it: *"Ephemeral turn/message history itself is not stored here"*). `runTurn` calls `agent.generate(event.text)` with a **single string** (`packages/core/src/sessionturn.ts:107`). T64's "last 20–50 messages" and T66.4's "recent exchange" have no source. **New ticket T70 (M), blocking T64 and T66.**
2. **Free text never reaches the agent in production.** `createTurnHandler` handles button callbacks and then `logTurn(event)` for everything else (`packages/telegram/src/turn.ts:58-62`). Telegram T37's own note says *"T37.2 is not wireable yet"*. So today Sobri only ever generates on scheduler wakes (`main.ts:94-95`). Ship the whole memory board and Sobri still has no conversation to remember. **No ticket on any board covers this.** New ticket T76 (M), blocking the owner's goal outright.
3. **T66's "reuse the per-chat mutex" is not implementable as written, and the race is real.** `closeIdle` deletes the entry *before* awaiting the hook (`session.ts:126-129`); `runTurn` then re-creates a fresh entry with a fresh queue for any message arriving during the writer's LLM call (`session.ts:84`). The writer runs outside every mutex in the system. Two overlapping closes on one chat both full-rewrite today's Diary entry, last writer wins, first writer's content is gone. **Fix in T66.5 (S) + the append model below.**
4. **Full-rewrite of one Diary entry per Session close is a lossy telephone game, ~5–20 generations deep per day.** Every close re-compresses the whole day's entry through an LLM that only saw *this* burst. Morning content is paraphrased away by evening, silently. T68's answer to over-cap — *"still over cap after rewrite → reject"* — additionally freezes a full Profile permanently and drops the newest fact instead of the oldest. **Move to append-then-compact: new ADR + T63 grain change (M).**
5. **FTS5 is available but useless for Russian, and you don't need it anyway.** I probed the actual runtime: `bun:sqlite` ships SQLite 3.51.0 with `ENABLE_FTS5`, and `unicode61` case-folds Cyrillic correctly — but `триггеры` does **not** match a stored `триггер`. `OMIT_LOAD_EXTENSION` is compiled in, so no Snowball/Russian stemmer can ever be loaded. Meanwhile the dataset is ~365 rows per chat per year; a `LIKE` scan is microseconds. **T65 should be a normalized prefix-match in TS, no FTS5, no index (S).**

---

## 0. What actually exists vs what the tickets assume

| Ticket assumes | Reality |
|---|---|
| T63: "core T10 ledger schema / migrations" | Real. `migrate.ts:14-140`, migrations `001`–`007`, ledger `schema_migrations` at `:142-162`, applied in a transaction at `:173-177`. Adding `008` is safe. |
| T63: "Day keys from core T13" | Real and pure. `computeDayKey(settings, instant)` at `day.ts:169-186`. |
| T64: "`buildTurnContext`" | Real, `turnpolicy.ts:208-220`. Emits **four lines of ids** — it is not a memory injection point today, and it is the *most volatile* block in the prompt. |
| T64: "agent T52 turn loop / `turnpolicy.ts`" | Real, `sessionturn.ts:101-128`, `buildTurnInstructions` at `:254-270`. |
| T64: "Session history capped at the last 20–50 messages" | **Does not exist.** No message buffer anywhere. See finding 1. |
| T65: "core T24 Mastra tool bindings" | Real. `tools.ts:221-227`, 11 tools. Adding one is mechanical. |
| T66: "`onIdleClose` hook (core T20)" | Real but a bare `(chatId: string) => void \| Promise<void>` (`session.ts:39`), defaulted to `() => {}` at `:60`, and **never supplied by production** — `main.ts:74` constructs `new SessionHub()` with no options. |
| T66: "recent exchange" as writer input | **Does not exist.** See finding 1. |
| T66.5: "reuse the per-chat mutex" | **Not reusable.** See finding 3. |
| T69: "`memorystub.test.ts` assertions" | Real, `memorystub.test.ts:26-86`. The tool-id list at `:40-54` is an exact-set assertion, so T69.1 will be a one-line edit. Good design; keep it. |
| T69: "restart safety" | Trivially true today because there is nothing in RAM to lose. Becomes a real test only after T70. |

Two more facts worth putting on the record:

- `store.ts:32-33` opens SQLite with `foreign_keys = ON` and **nothing else** — no WAL, no `busy_timeout`. Fine for one process; it means a second process (`bun run boot`, a backup script) can hit `SQLITE_BUSY` with no retry. Not a Phase 2 blocker.
- `MODEL_ID=openai/gpt-4o-mini` (`.env:24`). All cost math below assumes that. Re-verify prices before quoting them at anyone.

---

## 1. T63 — Schema + store verbs

### Is Profile-per-chat / Diary-per-(chat, Day key) the right grain?

Profile-per-chat: yes. It is one row, read once per turn, written rarely. Nothing to argue.

Diary-per-(chat, Day key): **the key is right, the payload grain is wrong.** One markdown blob per Day means every Session close on that Day rewrites the whole blob. See §3 for the cost of that. My recommendation is to keep the `(chat_id, day_key)` identity — the digest, the recall dates and the "compact one day without touching neighbours" property all depend on it — and store the day's content as an **ordered list of notes** underneath it.

```sql
-- T63 migration 008 (proposed shape)
CREATE TABLE chat_profile (
  chat_id    TEXT PRIMARY KEY NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  body       TEXT NOT NULL DEFAULT '',
  body_chars INTEGER NOT NULL DEFAULT 0,
  revision   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE diary_notes (
  chat_id     TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  day_key     TEXT NOT NULL,          -- from computeDayKey, NOT FK'd to days
  seq         INTEGER NOT NULL,
  body        TEXT NOT NULL,
  body_chars  INTEGER NOT NULL,
  source      TEXT NOT NULL,          -- writer session id, or 'compaction'
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, day_key, seq)
);
CREATE INDEX diary_notes_recent ON diary_notes (chat_id, day_key DESC, seq);
```

**Do not FK `day_key` to `days(chat_id, day_key)`.** `days` rows are only created by `ensureOpenDay` (`day.ts:240`), called from `scheduler.ts:112`, `checkin.ts:193` and `deadline.ts:215`. A chat with `reminderTime = NULL` never gets one (`isReminderDue` returns false at `scheduler.ts:36`), and neither does a chat where nobody checked in. A Session close in such a chat would then hit an FK violation inside the writer. `check_ins` can afford that FK (`migrate.ts:105`) because its write path calls `ensureOpenDay` first; the writer's does not and should not — memory must not open ledger Days as a side effect.

**Do FK both tables to `chats(id) ON DELETE CASCADE`**, matching every other table (`migrate.ts:43,61,77,97,117`). That is the entire deletion story for one line of DDL — see §6.

### Metadata columns that free-form-markdown-only forecloses

T63 as written says "both holding free-form markdown" and lists no columns. Free-form applies to the **body**, not the row; ADR 0003 does not forbid columns beside it. Add now, because Phase 2 tickets already need them:

- `updated_at` / `created_at` — needed by T68 to prove compaction happened, and by any observability at all.
- `body_chars` — the budget unit (see §2). Lets T64 pick a digest window without loading every body, and lets T68 check a cap without re-measuring.
- `revision` — optimistic concurrency for the writer (`UPDATE … WHERE revision = ?`), which is how you make the §3 race detectable instead of silent.
- `source` — writer session id. This is the idempotency key: a retried writer replaces its own note, never someone else's.

`kind` I would **not** add. On the append model each note is one prose bullet; a taxonomy invites the structured-summary-fields design ADR 0003 already rejected.

### Migration safety over a Phase 1 DB

The runner is correct and idempotent (`migrate.ts:168-179`). Two rules T63 should state explicitly in the ticket, because both are one careless commit away:

1. **Never edit a shipped migration id.** `isApplied` (`:153-158`) skips by id, so editing `007` in place silently diverges every existing DB. T63 is a new `008`.
2. Migration `007` is `ALTER TABLE … ADD COLUMN` (`:136`) with no `IF NOT EXISTS` — SQLite has no such clause for columns. That is fine while the ledger is authoritative, but it means a hand-patched DB will hard-fail the whole `migrate()` transaction. Worth one sentence in T63.5's "migration from a Phase 1 DB" test: run `migrate()` twice against the same file and assert no throw and no duplicate rows.

### Concurrency / locking with the per-chat mutex

`bun:sqlite` writes are synchronous, one process, one connection — SQLite is not the contention point. The contention point is the **writer running outside the Session mutex** (finding 3, detailed in §3). T63 should ship a `withChatMemoryLock(chatId, fn)` — a `Map<string, Promise<void>>` chained exactly like `SessionHub.runTurn` does at `session.ts:87-93` — and every Profile/Diary write verb should go through it. Chat-scoped by signature, as T63.4 already requires for reads.

**Sizing: T63 M** (was implicitly S). The grain change and the lock are the added work.

---

## 2. T64 — Token budget and turn injection

### How is a "token" counted?

There is no tokenizer in the repo — `packages/core/package.json` has `@mastra/core` and `zod`, nothing else. Three options:

1. **Add `js-tiktoken`/`gpt-tokenizer`.** ~2 MB of BPE ranks, a cold-start cost on every process, and **wrong the moment `MODEL_ID` switches to DeepSeek** — the whole point of the magic-string model config (`agent.ts:5-11`) is that the provider is swappable. Rejected.
2. **Ask the provider.** A network round-trip to count tokens on a prompt you are about to send anyway. Absurd.
3. **Budget in characters with one documented divisor.** Correct.

Recommendation: **budget in characters, not tokens.** Define exactly one function and one constant:

```ts
/** RU prose on o200k_base runs ~2.5–3.2 chars/token; 2.5 deliberately under-estimates
 *  capacity (over-estimates tokens) so a budget is never quietly exceeded. */
export const CHARS_PER_TOKEN = 2.5;
export const estimateTokens = (s: string) => Math.ceil(s.length / CHARS_PER_TOKEN);
```

Why this is the honest answer, not the lazy one:

- The budget's job is **context discipline**, not billing. Nobody is reconciling this against an invoice.
- It is **deterministic and provider-independent**, so T64.5's and T68.4's tests do not break when a tokenizer package bumps its ranks.
- Critically: **T68 must use the same estimator as T64**, or its stated goal — *"No path can persist memory that the T64 injector would have to truncate"* — is unprovable. One shared function makes it a one-line assertion.

Store the char count (`body_chars`), express caps as chars in the constants module, and note the token equivalent in a comment. Add one calibration test that pins a short RU fixture's char count so a future divisor change is a deliberate edit.

**T64.1 (S), amended: budgets are char constants; `estimateTokens` is the single conversion site.**

### Where truncation happens

T64.4 says oldest-first at entry boundaries. Right. Two things it does not say and must:

- **Truncation must be a pure function of stored content — no clock, no `datetime('now')` in rendered text, no "2 дня назад".** The digest window must be computed from the chat's current Day key (`computeDayKey`, `day.ts:169`), not from `Date.now()`. Otherwise the same state renders differently at 23:59 and 00:01 and you cannot test it — or cache it (below).
- **The Profile is never truncated at read time.** T68's whole premise is that read-time truncation loses whatever sits at the end. If the Profile is over cap at injection time that is a *bug in T68*, and T64 should log it (`memory.injection.truncated{slice=profile}`) rather than quietly chop. Truncation at read applies to the digest only, and only by dropping whole oldest entries.

### Is the derived-on-read digest wasteful?

No. It is `SELECT … WHERE chat_id = ? AND day_key >= ? ORDER BY day_key DESC LIMIT 7` over a table with ~365 rows per chat per year, plus a string join. Microseconds. **Do not cache it for CPU.** ADR 0007 closed this question correctly.

There *is* a reason to care about stability, and it is not CPU — it is the prompt cache. Deterministic derivation (fixed ordering, fixed truncation, no clock) already gives you byte-identical output between turns, which is all the provider cache needs. So: make derivation deterministic and skip the cache entirely. **T64.2 stands, with "deterministic, clock-free" added as an acceptance criterion.**

### Prompt-prefix caching — is it being thrown away?

Measured, not guessed. For a `message` turn today:

| Block | chars |
|---|---|
| `buildInstructions("pan")` (peer foundation + face) | 2 527 |
| `buildTurnPolicy("message")` (4 blocks) | 4 981 |
| **Total system prompt** | **7 508 ≈ 2 700 tokens** |

That is comfortably over OpenAI's 1 024-token automatic-cache minimum, so prefix caching is live money on this prompt. The current order (`sessionturn.ts:260-269`) is already close to optimal: static Character → static policy → **volatile** `buildTurnContext` last. The one flaw already present is that `buildTurnContext` embeds `memberId` (`turnpolicy.ts:212`), which changes every time a *different person* speaks — in a five-person group that is most turns. So the cacheable prefix ends at ~2 700 tokens minus the context block, which is fine.

The way to throw it away is to insert memory in the wrong place. **Recommended assembly order — this is the concrete recommendation T64 should encode:**

```
1. SOBRI_PEER_FOUNDATION                 identical across every chat  → cross-chat cache reuse
2. active face card                      identical across chats on the same face
3. buildTurnPolicy(kind)                 identical across chats of the same turn kind
4. Chat Profile (capped)                 changes ~weekly per chat
5. Diary digest (derived, capped)        changes ~daily / per Session close
6. buildTurnContext(ids)                 changes every turn
```

Rules that follow from it, and that a reviewer should enforce:

- Memory goes **between policy and turn context**, never before the policy. Putting Profile above the Character block would invalidate ~2 700 cached tokens on every single writer edit.
- **Profile before digest**, because the digest changes more often (every Session close that upserts today's entry) than the Profile does (only when the writer emits a Profile edit — 0–2 edits/burst is stated as normal, so most closes touch neither).
- `buildInstructions` currently emits peer foundation → face voice (`characterprompt.ts:122-128`). Keep that order; it maximises the cross-chat shared prefix.
- Emit **nothing at all** for an empty slice, per spec — which also means an empty-memory chat has the *same* prefix as it did before memory shipped. Free correctness.

Cost framing so nobody over-invests: at gpt-4o-mini, 2 700 input tokens × 30 turns/day/chat ≈ $0.012/day uncached, ~$0.19/chat/month; caching the static prefix saves roughly half. Small in absolute terms. The reason to get the ordering right anyway is that it costs **zero** and the saving scales 10–20× the day someone bumps `MODEL_ID` to a frontier model.

### The unbuildable acceptance criterion

T64.3's *"Session history capped to last 20–50 messages"* cannot be implemented. There is no history. `runTurn` passes one string (`sessionturn.ts:107`). Either T64 drops that clause and defers it to T70, or T70 lands first. **Do not let this ship as "done" with a comment.**

---

## 3. T66 / T67 / T68 — the writer pass

### Cost per chat per day

Assumptions, stated so they can be argued with:

- gpt-4o-mini at $0.15/M input, $0.60/M output (`.env:24`). Verify before quoting.
- Idle timeout 7 min (`session.ts:28`).
- Writer input: writer system prompt with keep/never lists ~800 tok (RU, and RU is token-expensive), Profile ~250, today's entry ~300, burst transcript ~30 messages × 25 tok ≈ 750. **≈ 2 100 in, ~150 out.**
- **≈ $0.00041 per writer call.**

Now the call count, and this is where the ticket is wrong about its own granularity. `handleInboundEvent` calls `getOrStart` + `runTurn` for **every** group message and **every** callback query (`inbound.ts:87-88`). Slash commands are wired before the catch-all so they miss it (`main.ts:66-72`), but ordinary member-to-member chatter that never mentions Sobri opens a Session all the same. Scheduler wakes do too (`scheduler.ts:112`-ish → `hub.getOrStart`).

For a lively five-person recovery group: Reminder wake + Deadline wake + 5–15 conversational bursts separated by >7 min quiet. **~10–20 writer calls per chat per day ≈ $0.005–0.008/chat/day ≈ $0.15–0.25/chat/month.** At 100 chats, under $25/month.

**So cost is not the risk.** ADR 0007 rejected a per-message writer on cost grounds and that reasoning holds, but the Session-close granularity is not cheap for the reason the ADR thinks — it is cheap because the model is cheap. The two real costs are:

1. **Wasted calls.** A Reminder wake with zero member replies still opens and idle-closes a Session, and would still invoke the writer on a transcript containing only Sobri's own Reminder text. Same for a lone button tap. Add a **precondition: skip the writer entirely when the burst contains no inbound member text.** Free, and it removes ~30–50% of invocations. **T66.3 (S).**
2. **Write amplification.** 10–20 closes per Day, each full-rewriting the same Diary entry. That is the actual bill.

### Repeated closes rewriting the same Day entry

This is the design flaw I would block the board on. Concretely, with T66/T68 as written:

- Close #1 at 09:00 writes today's entry: *"Маша сказала, что триггер — вечер пятницы; обещала написать, если станет тяжело."*
- Close #4 at 14:00 sees today's entry plus a burst about something unrelated. It is asked to produce **one Diary upsert for the Day** — i.e. rewrite the whole entry. The model paraphrases what it did not write, because that is what LLMs do to text they are asked to reproduce alongside new content.
- Close #11 at 22:30 has run the 09:00 fact through **ten** rounds of paraphrase. "Вечер пятницы" is now "выходные". Maybe it is gone.

There is no diff, no merge, no provenance, and no way to detect the loss — T68.3 checks that "dates and open promises survived" only across the *compaction* rewrite, not across the ten ordinary ones. Nobody will ever notice this in a test; the owner will notice it as "Sobri forgot what I said this morning", which is precisely the failure the whole board exists to prevent.

### Smallest robust design: append-then-compact

Yes, append + compact beats full rewrite, and it is *smaller*, not bigger:

- **Writer emits at most one new note** per close (plus zero or more Profile edits). It is shown today's existing notes as read-only context — *"here is what is already recorded today; add only what is new, or add nothing"* — and it can never rewrite them. Zero edits stays the normal outcome, as T66.2 wants.
- **Append is `INSERT` with `seq = MAX(seq)+1`.** No read-modify-write, no lost update, no paraphrase drift. The morning fact is byte-identical at midnight.
- **Compaction is a separate, rare operation**, triggered only when `SUM(body_chars)` for the Day exceeds the per-entry cap. It rewrites the day's notes into fewer notes and writes them back with `source = 'compaction'`. It is the *only* lossy operation, so it is the only one that needs T68.3's dates/promises re-check — which is now a check on one operation per day instead of a hope across ten.
- **Idempotency falls out for free.** `(chat_id, day_key, source)` where `source` is the closing Session's id: a retried writer replaces *its own* note. `DELETE … WHERE chat_id=? AND day_key=? AND source=?` then `INSERT`, in one transaction.
- **Recall and the digest are unchanged** — both read the day's notes joined in `seq` order, which renders as exactly the same markdown a single blob would have.

This does change the ADR 0007 grain (one entry per Day → one *list* per Day). ADR 0007 already changed the grain once for exactly this class of reason, and it explicitly flagged the residual risk: *"quality now depends on the writer keeping one entry per day coherent rather than appending freely."* That risk has now been priced and it is too high. **Write ADR 0008 (S) and fold the grain into T63 (M).** The body stays free-form markdown, so ADR 0003 is untouched.

### Failure, retry, idempotency

T66 says malformed output is dropped and logged, never partially applied. Correct as far as it goes, and it is silent about everything else:

- **Retry: exactly one, with the schema error appended to the prompt, then give up.** Structured-output failures are overwhelmingly shape confusions that one repair round fixes; a second round rarely helps and doubles the tail latency you have to wait for at shutdown. Log the outcome either way.
- **Partial application** is impossible if Profile edits and the Diary append go in **one `db.transaction()`** — the pattern is already used at `migrate.ts:173-177`. T66.2 should state it.
- **A schema-valid but policy-violating payload** (T67.2's ledger-shaped content) must be rejected *as a unit*, not field-by-field, or you get a Profile edit applied with its matching Diary note dropped.

### The async fire-and-forget hazard

Real, and currently unhandled at every level:

- `scheduleIdleClose` fires a `setTimeout` and calls `this.closeIdle(chatId).catch(() => {})` (`session.ts:117-122`). **The catch is empty.** A writer that throws produces literally no signal anywhere. T66.3's "failure never fails the Session close" is satisfied by accident today, at the cost of being unobservable. The hook, not the hub, must log — the hub's swallow is correct and should stay.
- **Process exit mid-write loses the burst permanently.** `main.ts` has no SIGTERM/SIGINT handler at all (`main.ts:98-110`). On deploy or restart, every open Session's pending writer is dropped, and since transcripts are RAM-only there is no recovery path. Fix: on SIGTERM, stop accepting inbound, force-close all open Sessions, and `await Promise.allSettled(writers)` with a bounded timeout (size it from the observed writer p95 — see §5). **T66.3 (S).** A `session.writer.dropped_on_exit` counter tells you whether the timeout is right.
- **The mutex race** (finding 3). `closeIdle` deletes the entry at `session.ts:127` and only then awaits the hook at `:128`; a message arriving during the writer's LLM call re-creates an entry at `session.ts:84` and runs a turn concurrently with the writer. T66.5 as written — "reuse the per-chat mutex" — cannot be satisfied because the mutex the ticket means no longer exists at that point. Use the dedicated `withChatMemoryLock` from §1. The mildly stale read (new turn injects pre-writer memory) is acceptable; two concurrent writers on one Day are not, and the append model makes even that survivable.

### T68's "rewrite to fit, still over cap → reject"

Not a livelock — something worse, because a livelock is at least noisy.

- **The Profile freezes permanently and silently.** Once a chat's Profile is genuinely at cap, every subsequent edit gets rewritten, still exceeds, and is rejected. The Profile stops learning. Nothing surfaces this; the memory just quietly stops improving and the owner experiences it as "Sobri stopped picking things up".
- **It drops the newest fact, which is the most valuable one.** The rejected write is the one carrying today's information; what survives is whatever the Profile happened to accumulate first.

Replace "reject" with **"make room"**:

- **Profile**: on over-cap, the writer's rewrite pass is given the explicit instruction to drop the *least recently reinforced* material to fit, and the new edit is non-negotiable. If the rewrite still exceeds cap, apply it anyway, log `memory.profile.over_cap_persisted`, and let T64 log the read-time truncation. A loud over-cap Profile is strictly better than a frozen one — you can see it in the metric and fix the cap in Phase 3, which is exactly what Phase 3 is for.
- **Diary**: on over-cap, compact the **oldest notes for that Day**, never the newest. With the append model the new note is already durably written before compaction runs, so a compaction failure costs you nothing.

**T68.1 (M), rewritten. T68.3's post-rewrite check applies only to compaction (S).**

### T67

The policy content is fine and correctly scoped. Two notes:

- **T67.2 is the only load-bearing part** — a code-level payload check for ledger-shaped content (digits next to `стрик`/`заморозк`/`трезв`). `test-helpers.ts:120-133` already has `statesLedgerFact` doing exactly this heuristic for the *outbound* path. Reuse it; do not write a second one that drifts. **S.**
- **T67.5's tests cannot be written as stated.** *"a 'you always relapse on Fridays' inference is not stored"* is a claim about model behaviour, not about code. Against a fake writer it tests nothing; against a real one it is flaky. The ticket should split: the deterministic half (payload check rejects ledger-shaped content; no outbound line announces a save) goes in T67.5; the model-behaviour half moves to the eval harness (T72, §6) and is reported as a pass rate, not a green check. Leaving it as written produces a ticket that closes green while the guarantee is untested.

---

## 4. Ordering and dependencies

**Is shipping an uncapped writer then adding the gate right?** The data-migration objection is small: T66→T68 in the same phase before the live group runs means nothing to clean; if T66 does reach the live chat, T68's first compaction pass fixes it, since compaction is idempotent by construction. That is not the problem with the order.

The problem is that T66's genuinely hard parts — missing transcript, writer running outside every lock, write amplification, shutdown flush — are all **upstream** of caps, while T68 is a cheap gate. The current order front-loads the easy risk and back-loads the expensive one.

**Proposed order:**

```
T63  schema + store verbs + append/notes grain + withChatMemoryLock   (M)
T70  Session transcript buffer                          NEW, blocking (M)
T71  injectable writer provider + fixture corpus        NEW           (S)
T64  injection + char budget constants + assembly order               (M)
T66  writer wiring (own lock, idempotency, 1 retry, shutdown flush)   (M)
  +T67 save policy, shipped in the same batch as the prompt           (S)
T68  compaction (compact-oldest, never reject-newest)                 (M)
T65  capped recall                                                    (S)
T69  unstub + integration                                             (M)
```

Three changes from the board's order, each with a reason:

1. **T70 and T71 before T64/T66.** T70 is a hard blocker: T64.3 and T66.4 both name inputs that do not exist. T71 (inject the writer's agent factory the way `RunTurnDeps.createAgent` is already injected at `sessionturn.ts:86`) must come before T66 or T66's tests will need a network.
2. **T67 ships *with* T66, not after.** T67 is prompt text plus one payload check. Shipping a writer whose prompt lacks the never-list, even for one commit, means every burst it processes in that window can persist third-party facts and medical readings about real people in a live recovery group. That is not a sequencing preference.
3. **T65 moves after the writer.** Recall reads Diary entries that only the writer produces. Built before T66 it is tested exclusively against hand-written fixtures, and the thing that actually needs tuning — whether a Russian keyword query finds real writer prose — cannot be evaluated at all. It is also the least urgent for the owner's goal: for the first week every entry is inside the digest window, so recall returns nothing anyone would have missed.

---

## 5. Testability and observability

### Deterministic tests of an LLM writer

The pattern is already in this repo and proven — copy it exactly rather than inventing a second one. `RunTurnDeps.createAgent` (`sessionturn.ts:86`) exists specifically so the mutex is testable without a live model, and the T52.5 smoke test uses a fake agent that calls a real tool. Do the same for the writer: `MemoryWriterDeps.createWriter`, never `createSobriAgent` inline inside `onIdleClose`.

Layers, cheapest first:

1. **Fake writer returning canned structured edits.** Covers everything except prompt quality: zero-edit close writes nothing; malformed JSON applied nowhere; schema-valid-but-ledger-shaped payload rejected (T67.2); over-cap payload compacts oldest (T68); throwing writer still closes the Session and logs; a slow writer racing a reopened Session does not lose the append (finding 3). All deterministic, all sub-millisecond.
2. **Recorded real outputs as fixtures.** Capture ~20 genuine writer responses from the live group into `packages/core/src/fixtures/writer/*.json` and run the *validator* + *cap logic* against them. Tests our code against real model output shapes with no network. **S, and worth more than it costs** — LLM structured output fails in ways nobody hand-writes.
3. **Golden-prompt test.** Assert `buildTurnInstructions` output for a fixed store state is byte-identical across two calls and that the memory blocks land in the §2 order. This is the only mechanical guard on the prefix-cache ordering; without it the next person to add a prompt block will put it at the top.
4. **Prompt quality** is not unit-testable. See T72 below.

### Counters to log — specific names

There is no logger. `inbound.ts:63-73` already emits one JSON line via `console.log`; generalise that into a `metrics.ts` with a single `counter(name, fields)`. **Do not add a metrics dependency.**

Writer:
- `memory.writer.invocations{outcome=ok|schema_invalid|provider_error|skipped_no_user_content}`
- `memory.writer.latency_ms` — p50/p95. **This is what sizes the SIGTERM flush timeout.**
- `memory.writer.edits{kind=profile|diary, n}` — and specifically the **zero-edit rate**. If that is not ≥50%, the writer is hoarding and T67 is not holding.
- `memory.writer.input_chars{part=transcript|profile|today}`
- `memory.writer.retries`
- `session.writer.dropped_on_exit`

Caps — the only way Phase 3 can tune anything:
- `memory.profile.chars`, `memory.diary.day_chars` — distributions, not averages. The p95 is the number that sets the cap.
- `memory.diary.compactions{day_key}` and `memory.diary.notes_per_day`
- `memory.profile.over_cap_persisted` — the alarm that replaces T68's silent freeze.

Injection:
- `memory.injection.chars{slice=profile|digest|total}` per turn
- `memory.injection.truncated{slice}` — should be ~0 if T68 works; non-zero means the caps disagree.
- `agent.turn.prompt_chars`, plus `cached_prompt_tokens` if the provider surfaces it. **That field is the only way to verify the §2 ordering actually pays.**

Recall:
- `memory.recall.calls`, `memory.recall.empty_rate`, `memory.recall.results_n`, `memory.recall.latency_ms`

`empty_rate` deserves emphasis: given the Russian-morphology result in §0/finding 5, a keyword recall will miss more often than anyone expects, and the failure mode is *invisible* — the agent says "не помню" and the conversation moves on. If that rate is above ~40% the recall design is wrong and no amount of cap tuning fixes it.

---

## 6. Missing engineering work

**Must fix in Phase 2:**

- **T70 — Session transcript buffer (M).** A bounded per-chat ring of `{memberId, text, at}`, capped by count *and* by chars, dropped on close. It is the input to both T64.3 and T66.4. Cheapest home is `SessionHub` (it already owns the entry map at `session.ts:54`) or a sibling module keyed the same way. Must include Sobri's own replies, or the writer sees half a conversation.
- **T71 — injectable writer provider + fixture corpus (S).** §5, layers 1–2.
- **T73 — memory counters / structured log (S).** §5. Without these, Phase 3 "caps tuning" is guesswork and the board explicitly defers the real numbers to it.
- **T75 — rate / cost guard (S).** A per-chat cap on writer invocations per rolling 24 h (~40) and a global daily kill-switch that degrades to *skip the writer*, never to fail a Session close. The dollar exposure at gpt-4o-mini is small; what this actually bounds is **write amplification** and a pathological chat looping the writer. Pairs with the skip-empty-burst precondition.
- **Deletion path — fold into T63 (XS).** `REFERENCES chats(id) ON DELETE CASCADE` on both memory tables, matching `migrate.ts:43,61,77,97,117`. This system stores self-named addiction triggers and stated boundaries about identifiable people in a group chat. "There is no way to delete it" is not a defensible position, and the fix here is one clause of DDL. A `/forget` command is Telegram-board work and can wait; the schema affordance cannot.

**Defer to Phase 3:**

- **T72 — writer quality eval harness (M).** ~30 labelled RU transcript→expected-decision cases, run against the live model, reported as a pass rate. Scaffold the fixture format in Phase 2 (it is the same corpus as T71) and run it in Phase 3. This is the only thing that makes T67 a guarantee rather than a wish, and it is also how you decide whether the writer prompt needs a stronger model than the reply path.
- **T74 — export / backup (M).** `sobri.db` sits at the repo root, gitignored (`.gitignore:7`), with no backup. One `VACUUM INTO` on a timer is most of it. Also the honest answer to "can I have my data".
- **FTS5, if and only if triggered.** Named trigger: >2 000 diary notes in one chat **or** recall p95 >20 ms. If it triggers, use `tokenize='trigram'` — I verified it matches `триггер` against a stored `триггеры` where `unicode61` does not, and that it case-folds Cyrillic on 3.51.0. Not before.
- **WAL + `busy_timeout`** in `openStore` (`store.ts:32-33`). Only matters once a second process touches the DB (backup, admin client).

**Don't build:**

- **Embeddings / vector search.** The non-goal is correct and I would not break it. At ~365 notes per chat per year, a vector index buys nothing a normalized prefix match does not, and it adds a model dependency, a dimension-migration story and an index to keep in sync — for a corpus that fits in a single `SELECT`.
- **FTS5 in Phase 2.** §0/finding 5. `unicode61` cannot handle Russian inflection, `OMIT_LOAD_EXTENSION` (verified in `PRAGMA compile_options`) forecloses a Snowball tokenizer forever, and `LIKE` over a few hundred rows is already fast. T65 should normalize (lowercase, `ё`→`е`), split the query, truncate words ≥5 chars to a stem-length prefix, and match in TS or via `LIKE`. Crude Russian stemming, ~30 lines, deterministic, testable, and better recall than FTS5-unicode61 for this language.
- **Index maintenance jobs.** One `CREATE INDEX` covers every query on the board at this data volume. `PRAGMA optimize` on close is a one-liner if it ever matters; it does not yet.
- **A second model provider for the writer.** The non-goal is right. The writer is the cheap call; if quality demands more, raise the *shared* `MODEL_ID` and re-check the reply-path cost with the §2 caching in place.
- **A stored digest document.** ADR 0007 settled it; deriving is free.
- **Per-member CRM tables.** Right call, and the group-first argument in ADR 0007 holds.
