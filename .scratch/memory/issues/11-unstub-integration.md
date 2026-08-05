# T69 — Unstub Phase 1 memory + integration

Status: resolved

**Problem:** Agent T59 locked "no memory" as an explicit Phase 1 contract, and locked it well: `memorystub.test.ts` asserts no `profile`/`diary`/`memory` tool is registered **and** pins the exact eleven-tool surface so a Phase 2 addition has to edit the list on purpose; `buildTurnContext` output is asserted to carry no memory trace; `SOBRI_PEER_FOUNDATION` is asserted to still forbid «я сохранила»; and a Session with no `onIdleClose` is asserted to close cleanly. Phase 2 must retire those assertions **deliberately, in one place**, replacing each with its Phase 2 counterpart — not let them fail one by one and get patched away.

**Done when:** Each T59 guarantee is replaced by the Phase 2 contract it becomes:

| T59 asserted | Phase 2 asserts |
|---|---|
| No memory tool registered | Recall registered (read-only); **no** mid-Session Profile/Diary write tool; the pinned tool list updated deliberately |
| No memory trace in turn context | Memory injected, inside budget, empty → nothing, dates visible, slices in the T64.5 order |
| Peer foundation forbids «я сохранила» | Still forbidden, **with** the T76 forget acknowledgement as the one carve-out |
| `onIdleClose` no-op closes cleanly | Writer wired as the sole automatic write path; a failing writer still closes the Session, and now logs |

`tools.ts`'s Phase 2 header comment is updated to what actually shipped (T63–T69, T74–T77; T62 `wontfix`). An end-to-end test drives a Session over a real store: message → reply → idle close → writer edit → next Session injecting that memory. A second end-to-end covers the cross-chat contract from [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md): a member's Profile written in chat A is injected when they speak in chat B, while chat A's Diary and Chat Profile are **not** reachable from chat B. Restart safety holds: Profiles and Diary survive a process restart, the Session transcript does not ([session.md](../../../spec/session.md)).

**Depends on:** T63, T64, T65, T66, T67, T68, T74, T75, T76, T77; phase1-gaps T72/T73; agent T59 (the stub being retired), agent T52 (turn loop)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md), [spec/session.md](../../../spec/session.md), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md), [agent board 10-phase-1-memory-stub.md](../../agent/issues/10-phase-1-memory-stub.md)

**Out of scope:** Diary Character marks (agent T62 `wontfix`); Phase 3 caps tuning ([backlog.md](../backlog.md)); Telegram-side surfacing of memory; mid-Session memory write tools

**Tasks:**

- [x] **T69.1** Replace each `memorystub.test.ts` guarantee with its Phase 2 counterpart, including the pinned tool list
- [x] **T69.2** Update `tools.ts`'s header comment and any Phase 1 "no memory" notes in core
- [x] **T69.3** End-to-end: message → reply → idle close → writer edit → next Session sees it
- [x] **T69.4** End-to-end cross-chat: Member Profile crosses; Diary and Chat Profile do not
- [x] **T69.5** Restart test: Profiles and Diary survive; Session transcript does not
- [x] **T69.6** Assert no mid-Session memory write tool is registered — recall-only mid-Session

**Implementation note:** Production already wired `createMemoryWriterIdleClose` in `packages/telegram/src/main.ts` (T66). T69 retires the T59 stub contract in `memorystub.test.ts` (Phase 2 counterparts + T69.6 recall-only mid-Session) and adds e2e coverage in `memoryintegration.test.ts` (T69.3–T69.5). `tools.ts` / `session.ts` headers now describe the shipped Phase 2 surface (T63–T69, T74–T77; T62 `wontfix`).
