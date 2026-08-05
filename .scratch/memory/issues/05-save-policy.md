# T67 — Save policy (keep / never lists)

Status: resolved

**Problem:** Without an explicit policy the writer hoards: verbatim emotional messages, its own inferred "patterns" about a person, third-party gossip, medical readings. [memory.md](../../../spec/memory.md) now names both lists across two documents — person facts to the Member Profile, group facts to the Chat Profile — and they need to be enforced, not just documented.

Two traps specific to this product. The **self-named trigger** rule («the member's own words») does not survive paraphrase-generalisation: «сорвался после ссоры с женой» silently becomes «триггер: конфликты в семье», which is Sobri's reading wearing the member's clothes. And **"one-off episode detail with no future use"** on the never-list reads a running joke out of existence, when running jokes are the cheapest and lowest-risk continuity signal the product has.

**Done when:** The writer prompt carries both lists as rules, worded for two destinations. Member Profile keeps: name, address form, grammatical gender, goals and how a goal changed, self-named triggers **at the member's own level of specificity with the member's own noun**, coping strategies that worked, boundaries of all three kinds (audience, topic, fuss), volunteered life context, dated commitments in the member's life, and Sobri's own open promises. Chat Profile keeps: group tone and manners, running jokes and shared references, stated relationships between members, and lore pointers to older Diary threads. The never-list rejects: verbatim emotional messages (store the fact-shape, not the feeling-shape), agent-inferred patterns, one-off detail that is neither joke nor boundary nor commitment, what one member reports about another member's status or business, facts about people outside the chat that are not the member's own life, diagnoses and medical interpretation, and social connections inferred from who replies to whom.

A member's stated intention («завтра иду на группу») is stored as **the member's**, distinct from Sobri's promise to ask — the two look alike in prose and only one of them may later be voiced as a follow-up, or Sobri becomes a compliance officer and members start reporting to the bot.

Ledger state — Check-in statuses, streaks, Grace Token, settings, Checklist, sober-day counts, milestones — is rejected by a **check on the edit payload**, not only by prompt wording, since that is the load-bearing rule ([agent.md](../../../spec/agent.md) conflict rule). `test-helpers.ts:120-133`'s `statesLedgerFact` already implements this heuristic for the outbound path; reuse it rather than growing a second one that drifts. The same check rejects `ключ: значение` label prose, because the reply persona echoes the vocabulary it is shown and a case-file register survives into the chat.

Persistence narration stays forbidden — no «я сохранила», no permission-asking for ordinary saves — with **one** carve-out, owned by T76: a forget request may be acknowledged.

**Depends on:** T63, T74; ships **with** T66; agent T51 (peer foundation prompt)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (What Sobri remembers, Forgetting), [spec/agent.md](../../../spec/agent.md), [spec/vision.md](../../../spec/vision.md) (authenticity bar), [ADR 0007](../../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)

**Out of scope:** What may be *said* from stored material (T75 — this ticket is storage only); consent UX / per-save confirmation; a moderation model; the forget path (T76); GDPR-style export/erase tooling ([backlog.md](../backlog.md))

**Tasks:**

- [x] **T67.1** Keep lists into the writer prompt, split by destination (Member Profile vs Chat Profile), worded as rules not suggestions
- [x] **T67.2** Trigger material stored at the member's own specificity — no category abstraction
- [x] **T67.3** Never-list, narrowed so running jokes and lore survive; member-reports-on-member and third-party exclusions stated explicitly
- [x] **T67.4** Member's stated intention stored distinctly from Sobri's own promise
- [x] **T67.5** Payload check rejecting ledger-shaped content and `ключ: значение` label prose, reusing `statesLedgerFact`'s heuristic
- [x] **T67.6** Persistence-narration ban re-asserted for the Phase 2 prompt set, with the T76 carve-out named
- [x] **T67.7** Deterministic tests: payload check rejects a streak number, a Grace Token state, a settings value, and label-shaped prose; no outbound line announces a save. Model-behaviour claims (paraphrase-generalisation, "always relapses on Fridays") belong to the eval harness in [backlog.md](../backlog.md) and are reported as a pass rate, not asserted as a green check here

## Implementation notes

- `packages/core/src/ledgerfact.ts` — shared `statesLedgerFact` (was inline in `test-helpers.ts`).
- `packages/core/src/memorypolicy.ts` — payload gate: ledger, settings values, label prose (`открыто:` allowlisted), first-person Sobri.
- `packages/core/src/memorywriterprompt.ts` — keep/never rules + intention vs promise + T76 carve-out named.
- `SOBRI_PEER_FOUNDATION` — forget ack carve-out named beside the persistence ban.
- Tests: `memorypolicy.test.ts`.
