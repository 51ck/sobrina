# Agentic Session

Idea-level lifecycle. Distinct from **Day**. ADR: [0004](../docs/adr/0004-agentic-session-vs-day.md).

## What it is

One in-flight conversation runtime **per chat**:

- Triggered by Telegram events or scheduler events (Reminder, Deadline, …)
- `getOrStart(chat)` — at most one Session at a time
- Each event resets an **idle timeout** (~5–10 minutes quiet; exact number in tech)
- Turns are **serialized** (mutex per chat) — no overlapping generates
- Optional short coalesce (1–2s) only for button/edit spam — not for delaying answers
- Idle fire → close Session → **Memory writer** hook → drop ephemeral history

## What it is not

- Not the Check-in Day (Day outlives many Sessions)
- Not “wait until idle before answering”
- Not a whole-evening open context from Reminder to Deadline

## Memory timing

- **Sole automatic persistence** is the Memory writer on Session close ([memory.md](memory.md), [ADR 0007](../docs/adr/0007-dated-diary-capped-recall-memory-writer.md)) — Member/Chat Profile edits and an appended note on today’s Diary entry ([ADR 0008](../docs/adr/0008-diary-append-notes-compact-on-cap.md))
- Mid-Session there are **no** memory write tools; corrections, “remember this” and “forget this” live in Session context and are picked up at close
- Recall of this chat’s older Diary may run mid-Session (read only)
- The writer is skipped when the Session held no member speech
- Process restart loses RAM Session; durable Profiles, Diary, Days, Check-ins survive

## Scheduler

Reminder and Deadline each wake a short Session to act, then idle-close like any other burst.
