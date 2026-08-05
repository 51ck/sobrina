# T76 — Forget path

Status: resolved

**Problem:** In an accountability group «удали это», «не пиши про это», «это между нами» is not an edge case, and today there is no code path at all. Two things are broken independently:

1. **Saying nothing is the compliant behavior.** `spec/memory.md` bans persistence narration («я сохранила») and T67 re-asserts it. With no carve-out, the correct response to «забудь это» is silence — which reads as refusal, or as a machine that does not care. That is the worst available option.
2. **The request cannot reach old material.** The writer sees the recent exchange, the Profiles, and today's notes. "Forget what I said last week" is structurally impossible to honor, because the writer never sees that Day.

[ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md) raises the stakes: a forget request in one chat must bind a Member Profile that other chats read.

**Done when:** A forget request removes the material — from the Member Profile, from today's Diary notes, and from older Diary Days via a bounded targeted pass reusing T65's matcher. Removal is real: the text is gone, not hidden behind a flag and not replaced by a tombstone.

**Nothing is recorded about the request.** No «не вспоминать про X» directive line, no forbidden-topic list — a note saying "never store X" is still storing X, and in a document that crosses chats it is worse than the fact. The accepted consequence, stated in the ticket and in the spec: if the person raises the topic again later it may be saved again, exactly as a friend would.

Sobri acknowledges once, in voice, with no mechanism — «Ок, забыли», never «удалила из профиля». This is the **single** carve-out to the persistence-narration ban and it needs the matching change in the peer-foundation prompt set, or T67's rule makes the correct behavior a test failure.

The removal runs in the writer pass on Session close like every other write ([session.md](../../../spec/session.md)) — the acknowledgement is immediate, the removal is not, and the member cannot perceive the difference. Detecting the request is the writer's job, at top priority: an explicit forget request outranks every keep rule and is placed above the keep list in the prompt, not appended as a footnote.

**Depends on:** T63, T65 (matcher for older Days), T66 (writer pass), T67 (the ban being carved out), T75 (voicing)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Forgetting), [spec/session.md](../../../spec/session.md), [spec/agent.md](../../../spec/agent.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)

**Out of scope:** A `/forget` command with confirmation UI — the speech act belongs in speech; an audit log of deletions (it would re-record what was asked to be removed); GDPR-style erase-everything tooling ([backlog.md](../backlog.md)); per-member data export

**Tasks:**

- [x] **T76.1** Writer prompt: forget request at top priority, above the keep list, outranking every keep rule
- [x] **T76.2** Removal from the Member Profile and today's notes in the same pass
- [x] **T76.3** Bounded targeted removal over older Days (recent window, capped entry count) reusing T65's matcher
- [x] **T76.4** Acknowledgement carve-out to the persistence-narration ban, in the prompt set and in T67's rule text
- [x] **T76.5** Explicitly no record of the request — no directive line, no forbidden list, no tombstone
- [x] **T76.6** Tests: material named in a forget request is absent from the Member Profile and from older Days afterwards; no artifact of the request exists anywhere in the store; the acknowledgement line is produced and mentions no mechanism; an ordinary save still produces no narration

**Implementation note:** Writer emits `forgetQueries`; `memoryforget.ts` strips matching Profile lines and Diary notes via `diaryBodyMatchesQuery` (T65). Window: last 14 Days / 40 notes. `diaryNote` suppressed when forgetQueries present. Ack lives in `SOBRI_PEER_FOUNDATION` + `VOICING_POLICY` («Ок, забыли»). Payload tombstones rejected as `forget_artifact`.
