# T77 — Memory observability

Status: resolved

**Problem:** Every number on this board is provisional and Phase 3 is supposed to tune them ([backlog.md](../backlog.md)) — but nothing measures anything, so tuning would be guesswork. Worse, three of this board's failure modes are **silent by construction** and only a counter can surface them: a Profile persisting over cap (T68), a writer hoarding instead of returning zero edits (T67), and a recall that returns nothing while the conversation moves on (T65). There is no logger in the repo; `inbound.ts:63-73` emits one JSON line via `console.log` and that is the whole of it.

**Done when:** A single `counter(name, fields)` helper generalises the existing JSON-line pattern — no metrics dependency, no new infrastructure — and the memory paths emit the counters below. Distributions matter more than averages for the cap work: the p95 is the number that sets a cap, and an average hides the chat that needs the change.

Writer: invocations by outcome (ok / schema-invalid / provider-error / skipped-no-member-speech), latency (p50/p95 — this is what sizes T66.9's shutdown timeout), edits per pass by kind, **zero-edit rate**, input size by part, retries, and writers dropped on exit.

Caps: Profile size, Diary size per Day, notes per Day, compaction count, and over-cap persists.

Injection: injected size per slice per turn, truncation events (should be ~0 if T68 holds; non-zero means the caps disagree), total prompt size, and cached prompt tokens where the provider reports them — the only way to verify T64.5's assembly order actually pays.

Recall: calls, **empty rate**, result count, latency.

Two of these are alarms rather than gauges. A zero-edit rate below roughly half means the writer is hoarding and T67 is not holding. A recall empty rate above roughly 40% means the matcher is wrong and no amount of cap tuning fixes it — and that failure is invisible in normal operation, because the agent simply says «не помню» and the conversation moves on.

**Depends on:** T64, T65, T66, T68

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (Injection budgets), [architecture.md](../../../tech/architecture.md), [backlog.md](../backlog.md) (what these numbers feed)

**Out of scope:** A metrics backend, dashboards or alerting; per-member analytics; logging memory *content* — counters and sizes only, never the prose

**Tasks:**

- [x] **T77.1** `counter(name, fields)` helper generalising the existing JSON-line log
- [x] **T77.2** Writer counters, including outcome breakdown and zero-edit rate
- [x] **T77.3** Cap counters as distributions, including over-cap persists
- [x] **T77.4** Injection counters per slice, truncation events, prompt size, cached tokens where available
- [x] **T77.5** Recall counters, including empty rate
- [x] **T77.6** Tests: counters fire on each path; no memory prose appears in any emitted field

**Implementation note:** `packages/core/src/counter.ts` emits `{ counter, ...fields }` JSON lines (same transport as `event:` logs). Writer → `memory.writer` (+ `memory.writer.dropped_on_exit`); caps → `memory.cap` size samples; injection → `memory.injection.slice` / `memory.injection` / optional `memory.injection.usage` cached tokens; recall → `memory.recall`. Never Profile/Diary/query prose in fields. Tests in `memoryobservability.test.ts` + `counter.test.ts`.
