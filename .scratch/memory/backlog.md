# Memory backlog

Work the three-specialist review surfaced that is **not** in the Phase 2 deck ([spec.md](spec.md)). Nothing here blocks Phase 2. Reviews: [review/](review/).

Two lists: things to do later, and things that were considered and rejected — the second list is the more useful one, because these keep getting re-proposed.

## Deferred to Phase 3 (polish / tuning)

| Item | Why it waits | Triggered by |
|---|---|---|
| **Caps tuning** — Profile, digest, recall, per-Day Diary, idle timeout | Every number on the board is a starting guess. Tuning needs real distributions, which T77 is what produces | T77 counters running against a live group for a few weeks |
| **Writer quality eval harness** — ~30 labelled RU transcript → expected-decision cases, run against the live model, reported as a pass rate | The only thing that makes T67 a guarantee rather than a wish. Model-behaviour claims cannot be unit-tested; T67.7 deliberately keeps them out of the green-check set. Scaffold the fixture corpus during T66 (same corpus as the fake-writer fixtures), run it in Phase 3 | T67 shipping; also the way to decide whether the writer needs a stronger model than the reply path |
| **Recorded-output fixture corpus** — ~20 real writer responses captured from the live group, replayed against the validator and cap logic | Tests our code against real structured-output shapes, which fail in ways nobody hand-writes | First live chat |
| **Recall period horizon** (default 60–90 days unless the member names something older) | Matters once Diaries are months deep; irrelevant in week one | Diary depth |
| **Compaction priority tuning** — how aggressively slip-episode prose is dropped first | T68.3 states the order; the ratios need real Diary volume | T77's per-Day size distribution |
| **Proactive messaging on a dated commitment** — Sobri opening a conversation because today is the court date | Phase 2's win is that Sobri already knows when the person *does* speak. Opening unprompted needs a scheduler beat and a "don't be creepy" policy, and it is a separate product decision — the easiest thing in this design to make feel like surveillance | Product call |
| **Milestone surface** — «сегодня у Кирилла 100 дней» | Derivable from the ledger (`check_ins` + streaks), so it is a stats read plus a scheduler beat, **not** memory prose. Putting day counts in memory violates the conflict rule | Product call; roadmap Phase 3 already lists milestones |
| **"What do you remember about me?" answer shape** | T75 states the rule (short, plain, neither refusal nor dump). Worth its own copy pass once members actually start asking | Observed use |
| **Export / backup** — `VACUUM INTO` on a timer | `sobri.db` sits at the repo root, gitignored, with no backup. Also the honest answer to "can I have my data" | Before any real deployment |
| **WAL + `busy_timeout`** in the store opener | Only matters once a second process touches the DB (backup script, admin client). One process today | A second process |
| **FTS5 with trigram tokenizer** | Only if T65's normalized prefix match proves insufficient. Named trigger: >2 000 Diary notes in one chat **or** recall p95 >20 ms. `unicode61` is useless for Russian and `OMIT_LOAD_EXTENSION` forecloses a stemmer, so trigram is the only viable FTS5 shape | T77's recall latency and empty-rate counters |

## Rejected — do not build

Each of these was proposed by a reviewer or is an obvious next thought, and each is a bad trade at this size.

- **Embeddings / vector recall.** A few hundred notes per chat per year. A vector index buys nothing a prefix match does not, and adds a model dependency, a dimension-migration story and an index to keep in sync.
- **Per-member CRM tables with typed fields.** Free-form prose is the [ADR 0003](../../docs/adr/0003-memory-markdown-and-injection.md) bet and it still holds; [ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md) gives per-person facts a home without a schema for them.
- **Loading every member's Profile each turn.** The rejected shape in [ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md) — speaker's Profile plus a roster line.
- **A queryable store of upcoming dates.** Considered and declined for Phase 2: dated commitments stay prose in the Member Profile, and `todayKey` is already in the prompt so comparison works. The cost is that dates for *non-speaking* members never surface and expiry is the writer's job rather than a `WHERE` clause. Revisit only if that proves to be the thing that breaks.
- **A durable "never save X" list.** Recording what to forget is still recording it — and in a document that crosses chats, worse than the fact itself. T76 removes and keeps nothing.
- **A `/forget` command with confirmation UI.** The speech act belongs in speech; a command turns memory into a system users administer.
- **Per-save consent prompts.** Consent theatre destroys the chat-member illusion more thoroughly than any leak.
- **Sentiment / risk / relapse-prediction classifiers.** The "you always relapse on Fridays" ban wearing an ML hat.
- **Inferred social graphs** from who replies to whom. Stated relationships only.
- **Per-fact TTL columns, decay curves, importance or salience scores.** Overengineering for a group of six; the digest window and recall ranking already age material naturally.
- **A separate reflection / consolidation pass over old Days.** T68's compaction is the only rewrite, deliberately.
- **A stored digest document.** [ADR 0007](../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md) settled it — deriving is free.
- **A second model provider for the writer.** If quality demands more, raise the shared model and re-check the reply-path cost with T64's caching order in place.
- **Cross-chat Diary or Chat Profile.** Only the Member Profile crosses.
- **An audit log of deletions.** It would re-record exactly what someone asked to have removed.
- **Index maintenance jobs.** One index covers every query on the board at this volume.

## Open risk carried into Phase 2

[ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md) puts recovery-substantive material in a document readable in every chat the member shares with Sobri, and prevents disclosure at the **voicing** layer (T75) rather than by storage scoping. That makes prompt discipline load-bearing where a schema boundary used to be. It is backed by trace tests, not by a guarantee. If T77's counters or live observation show voicing rules being crossed, the fallback is the split-document design [ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md) rejected: a crossing identity slice and a chat-local sensitive slice.
