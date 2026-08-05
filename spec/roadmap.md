# Roadmap

Product phases — not build tickets. Build tickets live under [`.scratch/`](../.scratch/) (foundation, core, telegram, agent, character, memory — see [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md)).

## Phase 0 — Spec lock (current)

- DOX + `CONTEXT.md` + `spec/` + ADRs
- Shared understanding from domain grill
- Character faces + Sobri rename: [`.scratch/character/`](../.scratch/character/) **T70** (then **T71**) — resolved

## Phase 1 — Core + Telegram MVP

- Agentic core + Telegram adapter (Mastra, group)
- Reminder + Deadline + Check-in verbs + Checklist
- Grace Token + Streak reads
- Day Summary
- `/settings` + Character force-choose + admin title
- Clean-slate install

## Phase 1½ — Phase 1 gaps

- Free text reaches the agent; Session transcript exists ([`.scratch/phase1-gaps/`](../.scratch/phase1-gaps/spec.md)). Blocks Phase 2

## Phase 2 — Memory + conversation depth

- Member Profile (crosses chats) + Chat Profile + dated Diary, hybrid injection, capped recall, memory writer on Session close ([`.scratch/memory/`](../.scratch/memory/spec.md), [ADR 0007](../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [ADR 0008](../docs/adr/0008-diary-append-notes-compact-on-cap.md), [ADR 0009](../docs/adr/0009-member-profile-crosses-chats.md))
- Names, address forms, grammatical gender; voicing rules; forget path
- Manners corrections (via writer on close); richer Q&A / full stats

## Phase 3 — Polish

- UX edges (quiet Day copy, milestones if wanted)
- Caps tuning (idle timeout, caption max, memory budgets — [memory.md](memory.md) starting numbers)
- Memory backlog: writer eval harness, backup/export, recall horizon ([`.scratch/memory/backlog.md`](../.scratch/memory/backlog.md))

## Phase 4 — Stewardship

- Admin / second client only when needed (HTTP)
- Ops stats

## Explicitly deferred

- sushkobot V1 DB import
- Per-person Reminder times
- Monetization
- Intox “quality / hollow milestone” surface from V1 (Antistreak exists under the hood only)
- Diary Character marks (face is settings only; agent T62 `wontfix`)
