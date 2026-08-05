# T65 — Capped recall tool

Status: resolved

**Problem:** [ADR 0003](../../../docs/adr/0003-memory-markdown-and-injection.md) says "full Diary only via recall tool", which as written is an unbounded read — one call could blow the whole context. Recall must answer a **question**, not open the archive ([ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md)).

Two failures the naive version ships with, both fatal and both quiet:

1. **It never fires.** The agent sees the Profiles and the last few Days. When someone says «помнишь, я тебе про суд рассказывал?», nothing in context contains «суд», so from the model's point of view there is nothing to recall and the honest reply is «не помню» — worse than silence for a companion. An agent cannot search for what it does not know exists.
2. **It would not match.** Substring matching over Russian prose fails the moment the *query* is inflected: «на суде» is not a substring of a stored «суд». FTS5 does not rescue it — the runtime has FTS5 with `unicode61`, which case-folds Cyrillic but does **not** match «триггеры» against a stored «триггер», and `OMIT_LOAD_EXTENSION` is compiled in, so no Russian stemmer can ever be loaded. At a few hundred notes per chat per year a scan is microseconds anyway.

**Done when:** A recall tool takes a query plus an optional period and returns **at most ≈5** short dated notes, hard-capped in total size, newest-relevant first. Matching is a normalized prefix match in TypeScript: lowercase, `ё`→`е`, strip punctuation, tokenize the query, truncate tokens to a stem-length prefix, rank by distinct tokens matched, tie-break newest. Crude Russian stemming, deterministic and testable, documented as crude so Phase 3 can replace it without a spec fight. Results return the **window around the match**, not a note truncated from the top — truncating from the head can drop the very span that matched, and the model then concludes it found nothing.

Firing is solved on the injection side rather than by hoping: the Chat Profile carries **lore pointers** (one short line per durable topic with a first-mention date), so the model can see that an older thread exists and aim a query at it, and a recall-trigger rule in the turn policy tells it to recall before answering when a member references something not in the digest — mirroring the `TOOL_AUTHORITY_POLICY` pattern that already reliably forces a tool call before any number.

Empty result is a first-class outcome the agent reports plainly; the tool description forbids improvising a memory when nothing matched, and a test asserts the agent path handles it without inventing. Recall is chat-scoped and cannot be pointed at another chat — the Member Profile crossing chats does not make the Diary cross ([ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)). Recall is **not available on `reminder` and `deadline` turns** (T64.6).

**Depends on:** T63, T64, T66 (built after the writer, so matching is tuned against real writer prose rather than hand-written fixtures); core T24 (Mastra tool bindings)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Recall), [spec/agent.md](../../../spec/agent.md) (authority, conflict rule), [ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md)

**Out of scope:** Embeddings / vector search; FTS5 (see above — revisit only on the trigger named in [backlog.md](../backlog.md)); recalling ledger facts (those are stats verbs — core T18); cross-chat search; writing from the recall path

**Tasks:**

- [x] **T65.1** Normalized prefix matcher over Diary notes: query + optional period → ranked notes
- [x] **T65.2** Hard caps: ≤5 results, total size capped, each result a window around the match with its Day's date
- [x] **T65.3** Register as an agent tool with a description forbidding improvisation on empty; not registered for `reminder` / `deadline` turns
- [x] **T65.4** Lore-pointer section maintained in the Chat Profile (writer-side) so older threads are discoverable
- [x] **T65.5** Recall-trigger rule in the turn policy for conversational turns, mirroring `TOOL_AUTHORITY_POLICY`
- [x] **T65.6** Chat scoping enforced in the verb, not the prompt
- [x] **T65.7** Tests: inflected query matches stored prose («на суде» finds «суд»); `ё`/`е` folding; cap holds when many notes match; the matched span is visible in every result; empty result path; period filter; another chat's notes never returned

## Implementation notes

- `packages/core/src/memoryrecall.ts` — `recallDiary` verb; crude RU bidirectional stem-prefix matcher (documented as crude); window around match; ≤5 / char budget caps.
- `packages/core/src/memorybudget.ts` — `RECALL_MAX_RESULTS`, `RECALL_RESULT_BUDGET_CHARS`, `RECALL_WINDOW_RADIUS_CHARS`.
- `packages/core/src/tools.ts` — `recall-diary` tool bound to turn `chatId`; omitted for `reminder` / `deadline`; description forbids inventing on empty.
- `packages/core/src/sessionturn.ts` — `createProductionAgentFactory` passes `kind` + `chatId` into `createSobriTools`.
- `packages/core/src/turnpolicy.ts` — `RECALL_POLICY` on conversational turns.
- `packages/core/src/memorywriterprompt.ts` — Chat Profile `## указатели` lore-pointer section.
- Tests: `memoryrecall.test.ts`, `memoryrecall.policy.test.ts`, plus tools/stub/writer/reminderturn updates.
