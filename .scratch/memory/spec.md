# Memory (Phase 2)

Member Profile, Chat Profile and dated Diary; injection, capped recall, the memory writer, voicing, forgetting. Spec: [memory.md](../../spec/memory.md), [session.md](../../spec/session.md), [agent.md](../../spec/agent.md). ADRs: [0003](../../docs/adr/0003-memory-markdown-and-injection.md), [0007](../../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [0008](../../docs/adr/0008-diary-append-notes-compact-on-cap.md), [0009](../../docs/adr/0009-member-profile-crosses-chats.md). Arch: [architecture.md](../../tech/architecture.md). Glossary: [`CONTEXT.md`](../../CONTEXT.md).

IDs **T63–T69** and **T74–T77**. Rebuilt after a three-specialist review (memory systems, engineering, psychology) — see [review/](review/).

Phase 1 gaps T72–T73 are **resolved** (free-text turns + Session transcript). Writer tickets still consume that transcript.

## Why

Phase 1 ships **no** memory: no tables, no memory tools, `onIdleClose` is a no-op ([10-phase-1-memory-stub.md](../agent/issues/10-phase-1-memory-stub.md)). Phase 2 turns that stub into a companion that knows who it is talking to — remembers names and how people are addressed, carries what someone is going through, and can be asked to forget.

Four rules the whole board serves:

1. **Meaning in memory, facts in the ledger.** Check-ins, statuses, streaks, Grace Token, settings, Checklist, day counts, Character face are never memory prose ([agent.md](../../spec/agent.md) conflict rule).
2. **Nothing unbounded reaches the prompt.** Profiles capped, digest derived from the last few days, recall capped, Session history capped, and nothing may be *stored* that injection would then truncate.
3. **Sole automatic write on Session close.** No mid-Session memory write tools; corrections and forget requests live in Session context until the writer runs.
4. **Storage is wide, voicing is narrow.** The Member Profile crosses chats, so what may be *said* — and to whom, and on which turn — is what protects the member, not the storage boundary ([ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md)).

## What changed from the first draft of this board

| Was | Now | Why |
|---|---|---|
| One chat Profile holding everything | **Member Profile keyed by member, crossing chats** + Chat Profile for group-level material | Owner goal is "remember names"; `memberId` is already globally stable. [ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md) |
| Diary entry rewritten on every Session close | **Appended notes**, rewritten only by compaction | 10–20 closes/day means ~15 lossy re-encodings of the morning's material. [ADR 0008](../../docs/adr/0008-diary-append-notes-compact-on-cap.md) |
| Over-cap write → reject | Over-cap → **make room**, never drop the newest fact | Reject freezes the Profile permanently and silently, and discards today's information |
| Budgets in tokens | Budgets in **characters**, one shared estimator | No tokenizer dependency, provider-independent, and lets T68 assert against T64 in one line |
| Recall built before the writer | Recall built **after** | It can only be tuned against real writer prose |
| Voicing left to agent T51 | Its own ticket (**T75**) | T51 is resolved and its shipped prompt contains no member-privacy rule at all |
| No forget path | **T76** | Members will ask |

## Themes

| ID | Theme |
|---|---|
| **T63** | Schema + store verbs — Member Profile, Chat Profile, Diary notes per Day, per-chat memory lock |
| **T74** | Member identity — display name, address form, grammatical gender |
| **T64** | Turn injection — speaker's Profile + roster + Chat Profile + digest, char budgets, prompt assembly order, turn-kind gating |
| **T66** | Memory writer pass — own prompt, structured output, appends one Diary note, idempotent, guarded ← **resolved** |
| **T67** | Save policy — keep/never lists, payload check, no label prose ← **resolved** |
| **T75** | Voicing rules — who may hear what, on which turn, in which chat ← **resolved** |
| **T68** | Caps enforcement — compress on write, compact oldest, never reject the newest ← **resolved** |
| **T65** | Capped recall — query + period → ≈3–5 short dated notes, Russian-tolerant matching ← **resolved** |
| **T76** | Forget path — remove it, leave no trace of the request ← **resolved** |
| **T77** | Observability — the counters Phase 3 needs to tune any of these numbers ← **resolved** |
| **T69** | Unstub + integration — retire the T59 guarantees, end-to-end tests ← **resolved** |

## Suggested build order

```text
phase1-gaps T72–T73, T78–T79  ← resolved, other board

T63 schema + store verbs + memory lock   ← resolved
T74 member identity                      ← resolved
T64 injection                              ← resolved
  → T66 writer pass  +  T67 save policy   ← resolved (shipped together)
  → T75 voicing rules                     ← resolved
  → T68 caps enforcement                  ← resolved (lands so live chats won't persist over-budget text)
  → T65 recall                 ← resolved (after the writer, so it is tuned on real prose)
  → T76 forget path            ← resolved (reuses T65's matcher)
  → T77 observability          ← resolved
  → T69 unstub + integration   ← resolved
```

**T67 ships with T66, not after.** A live writer whose prompt lacks the never-list persists third-party facts and medical readings about real people, in a real recovery group, for however long the gap lasts. That is not a sequencing preference.

**T68 may lag T66 by a commit, not by a release.** T66 can persist over-budget text until T68 lands; do not point a live chat at it before then. **T68 is now resolved** — the over-budget persist gap is closed.

## Non-goals

- Loading every member's Profile on each turn (the speaker's, plus a roster line — [ADR 0009](../../docs/adr/0009-member-profile-crosses-chats.md))
- Replacing free-form prose with structured summary fields (would overturn [ADR 0003](../../docs/adr/0003-memory-markdown-and-injection.md))
- A queryable store of upcoming dates — dated commitments stay prose in the Member Profile
- A writer model call per inbound message (cost; Session close is the granularity)
- Mid-Session memory write tools (corrections and forget requests wait for close)
- Cross-chat **Diary** or **Chat Profile** — only the Member Profile crosses
- A `/forget` command with confirmation UI — the speech act belongs in speech
- Per-save consent prompts
- Embeddings / vector search; FTS5 (see T65 — `unicode61` cannot match Russian inflection and no stemmer can be loaded)
- A second model provider for the writer
- Character marks in Diary (face is settings; agent T62 `wontfix`)
- Storing ledger state as prose
- Locking final numbers (Phase 3 caps tuning — [backlog.md](backlog.md))

## Related

- Blocking board: [phase1-gaps/spec.md](../phase1-gaps/spec.md) — T72 free-text wiring, T73 transcript buffer
- Agent board: [spec.md](../agent/spec.md) — T59 stub retired here; T62 Diary Character mark is `wontfix`
- Core board: [spec.md](../core/spec.md) — T20 Session hub, T24 tool bindings, T25 settings
- Reviews: [review/memory-expert.md](review/memory-expert.md), [review/engineer.md](review/engineer.md), [review/psychologist.md](review/psychologist.md)
- Deferred work: [backlog.md](backlog.md)
