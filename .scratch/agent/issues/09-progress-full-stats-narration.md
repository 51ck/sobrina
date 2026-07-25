# T58 — Progress and full stats narration

Status: resolved

**Problem:** Progress questions must use tool-backed full stats; Antistreak only when asked or inside full stats delivery.

**Done when:** Agent calls `fullStats` (core T18/T24) before numbers; narrates Streak, заморозка есть/нет, Longest, totals as returned; includes Antistreak when user asked for full stats or explicitly asks about slips series — not in unsolicited greetings/Summary.

**Depends on:** T52 ([03-session-turn-loop-tools.md](03-session-turn-loop-tools.md)), T53 ([04-conflict-rule-tools-win.md](04-conflict-rule-tools-win.md)), core T18.4, T24 ([../core/issues/09-streak-and-full-stats.md](../../core/issues/09-streak-and-full-stats.md), [../core/issues/15-mastra-tool-bindings.md](../../core/issues/15-mastra-tool-bindings.md))

**Spec / arch links:** [spec/stats.md](../../../spec/stats.md), [spec/agent.md](../../../spec/agent.md), [CONTEXT.md](../../../CONTEXT.md) (Full stats, Antistreak)

**Out of scope:** Fabricating totals; dumping full stats unsolicited

**Tasks:**

- [x] **T58.1** Prompt: progress/streak questions → `fullStats` (or progress read) tool first
- [x] **T58.2** Narrate bundle fields faithfully; заморозка from tool
- [x] **T58.3** Antistreak: only if requested or part of explicit full-stats ask
- [x] **T58.4** Smoke: mocked fullStats → reply contains tool numbers only

**Implementation note:** `packages/core/src/turnpolicy.ts` (`PROGRESS_POLICY`), added to `buildTurnPolicy`'s default (conversational) branch alongside `DAY_RESOLUTION_POLICY` and `CHECK_IN_POLICY` — a progress question is an ordinary message turn, not a new `SessionTurnKind`. Unlike T57's Summary, the `fullStats` bundle (core T18.4) always carries Antistreak, so "quiet unless asked" is a prompt rule here, not a data-shape guarantee — the policy text is the only thing keeping it out of an ordinary "как дела". Smoke test: `packages/core/src/progressturn.test.ts`, same fake-agent-plus-traced-tools pattern as T57's `summaryturn.test.ts` — one fixture asks a plain streak question (tool trace is exactly `["full-stats"]`, reply has no «антистрик»), one asks for full stats explicitly (all five bundle fields present, Antistreak included).
