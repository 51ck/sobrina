# T68 — Caps enforcement (Profile compression, Diary compaction)

Status: resolved

**Problem:** [memory.md](../../../spec/memory.md) says Profiles over cap must compress on write and that nothing may be stored which injection would then have to truncate. Without enforcement a Profile grows past its budget and gets silently truncated at read time — losing whichever facts happen to sit at the end, which are the most recently written ones.

The first draft's answer — *"rewrite to fit; still over cap → reject"* — is worse than the problem. A Profile genuinely at cap would have every subsequent edit rewritten, still exceed, and be rejected: the Profile **freezes permanently and silently**, and what it discards is today's information while keeping whatever it happened to accumulate first. Nothing surfaces it; the owner experiences it as "Sobri stopped picking things up."

**Done when:** The rule is **make room, never reject**. A Profile write that would exceed its cap triggers a compress-to-fit in the same writer pass, instructed to drop the least recently reinforced material — the new edit is non-negotiable. If the result still exceeds, it is **applied anyway** and logged as an over-cap persist (T77), because a loud over-cap Profile is strictly better than a frozen one and the cap is exactly what Phase 3 exists to tune. Diary Days have a per-Day cap; a Day over it is compacted by rewriting its **oldest** notes into fewer notes, marked as compaction, leaving other Days untouched — and since the new note is already durably appended before compaction runs ([ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md)), a compaction failure costs nothing.

Compaction is the **only** lossy operation in the memory system, so it is the only place the preservation check has to hold: after a rewrite, dates, open promises, boundaries and form of address must still be present. Slip-episode prose is what compaction drops first — the ledger owns the count honestly, and memory adding narrative on top only doubles the weight for the person who slips most.

Caps are checked with the **same estimator T64 injects against** (T64.1), so "no path can persist memory that injection would truncate" is a one-line assertion rather than two implementations drifting apart. **This ticket is the first hard over-cap gate** — T66 may have shipped without it; tests here prove the gap is closed.

**Depends on:** T63, T64 (budget constants + shared estimator), T66 (the writer pass does the rewriting)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Injection, Forgetting), [ADR 0003](../../../docs/adr/0003-memory-markdown-and-injection.md), [ADR 0008](../../../docs/adr/0008-diary-append-notes-compact-on-cap.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)

**Out of scope:** Cross-day summarization into a separate archive document; deleting old Days (recall still reads them); the forget path (T76); final cap numbers ([backlog.md](../backlog.md))

**Tasks:**

- [x] **T68.1** Profile cap check on write → compress-to-fit dropping least-reinforced material; still over → persist and log, never reject
- [x] **T68.2** Per-Day Diary cap; compaction rewrites the oldest notes for that Day only
- [x] **T68.3** Post-compaction preservation check: dates, open promises, boundaries, form of address; slip-episode prose dropped first
- [x] **T68.4** Anti-amnesia guard: a Profile compression that drops more than roughly half the previous body in one pass, or removes a Checklist member's material entirely, is rejected and logged
- [x] **T68.5** Tests: repeated writes keep a Profile under cap indefinitely and never freeze; the newest fact always survives; compaction of one Day does not touch neighbours; nothing persisted exceeds what T64 would inject, asserted with the shared estimator

## Implementation notes

- `packages/core/src/memorybudget.ts` — `DIARY_DAY_BUDGET_CHARS` (2000); Profiles reuse T64 `MEMBER_PROFILE_BUDGET_CHARS` / `CHAT_PROFILE_BUDGET_CHARS`; shared `estimateTokens`.
- `packages/core/src/memorycaps.ts` — `enforceProfileCap`, `enforceDiaryDayCap`, preservation anchors, slip-first drop, anti-amnesia (`ANTI_AMNESIA_KEEP_RATIO`).
- `packages/core/src/memorywriter.ts` — caps inside `applyMemoryWriterEdits` (same lock/tx); logs `memory.profile.over_cap_persisted`, `memory.profile.anti_amnesia_rejected`, `memory.diary.compacted`.
- Tests: `memorycaps.test.ts`, `memorywriter.test.ts` (T68.5 apply-path).
