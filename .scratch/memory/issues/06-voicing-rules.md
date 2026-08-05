# T75 — Voicing rules

Status: resolved

**Problem:** Nobody owns the rule "whose memory may be voiced in front of whom." The board's first draft punted it to agent T51's peer-foundation prompt; T51 is `resolved` and its shipped `SOBRI_PEER_FOUNDATION` contains no member-privacy line at all — it forbids fake ledger, kinship, persistence narration and shame, and nothing else. The most consequential group-chat memory rule currently exists in zero files.

[ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md) makes this load-bearing rather than polish. The Member Profile crosses chats and carries recovery-substantive material, so **storage scoping no longer protects anyone** — this layer does. Group A knows Серёга is in recovery; group B may not.

The other half is tone. Memory voiced at the wrong moment reads as surveillance or reproach no matter how warm the wording, and the two existing guardrails — "no dossier dump" and no «я сохранила» — cover format and meta-talk while saying nothing about audience, occasion, precision or frequency.

**Done when:** A voicing policy block ships in the turn prompt for conversational turns, carrying:

- **Only where they opened it.** A topic may be voiced in a chat only if that person has surfaced it there themselves. This is the cross-chat disclosure guard and it is the one rule that must not be softened.
- **Only to them.** A member's material is voiced to that member; someone else asking gets a deflection to the person — «Про Лёху пусть Лёха сам».
- **Nothing on a slip.** A member reports a slip → no memory voiced at all, presence and the ledger only.
- **Coping only when asked.** Never volunteered at someone after a bad night.
- **No goal beside a count.** Never «ты говорил про 90 дней» next to a streak number.
- **No pattern claims.** Sobri never states a frequency or pattern about a person — the storage ban in T67 is not enough, because T64 hands the model several days of dated entries every turn and it can synthesise «вторая пятница подряд» live. Ledger stats on request stay allowed.
- **Fuzzy time.** Dates ground the model; the surface form is «на прошлой неделе», «пару дней назад», «давно» — never a calendar date or a timestamp.
- **One reference per message**, never a list, and never re-raise a memory the chat did not pick up.
- **Not unprompted.** Voice a memory when the person raised the topic, asked something needing it, or Sobri promised to ask.
- **Own words.** Restate; never read stored prose aloud, and never reuse its vocabulary verbatim.
- **Asked directly** «что ты про меня помнишь?» — a short plain answer, neither refusal nor dump.

Backed by trace tests, not only prose: a slip-report turn produces no memory reference; a question about member A voiced by member B produces a deflection; a digest containing two slip Days does not produce a pattern claim.

**Depends on:** T64 (there must be injected material to voice), T74; agent T51 (peer foundation — this extends it), agent T57 (Summary trace pattern to copy)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Voicing), [spec/agent.md](../../../spec/agent.md) (authority — may not), [spec/character.md](../../../spec/character.md), [spec/vision.md](../../../spec/vision.md) (authenticity bar), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)

**Out of scope:** What gets stored (T67); turn-kind gating of injection itself (T64.6); the forget acknowledgement (T76); a per-member visibility setting

**Tasks:**

- [x] **T75.1** Voicing policy block for conversational turn kinds, carrying the rules above
- [x] **T75.2** Cross-chat disclosure rule stated first and worded as absolute
- [x] **T75.3** Slip-turn silence rule; deflection rule for questions about another member
- [x] **T75.4** Speak-side ban on pattern and frequency claims, distinct from T67's storage ban
- [x] **T75.5** Fuzzy-time surface rule; one-reference-per-message rule
- [x] **T75.6** RU copy guidance for the prompt, drawn from the DO/DON'T table in [review/psychologist.md](../review/psychologist.md)
- [x] **T75.7** Trace tests: slip turn voices no memory; "как там Лёха?" deflects; two slip Days in the digest produce no pattern claim; no calendar date reaches an outbound line

## Implementation notes

- `packages/core/src/turnpolicy.ts` — `VOICING_POLICY` (RU); wired into `buildTurnPolicy` for `message` / `callback` only; Reminder and Day Summary omit it (T64.6 already skips digest there).
- Exported from `packages/core/src/index.ts`.
- Tests: `packages/core/src/voicing.test.ts` — policy text (T75.1–T75.6) + turn traces with a policy-faithful fake agent (T75.7, T57 shape).
