# Memory

Memory engine lives in the agentic core (not the Telegram adapter). ADRs: [0003](../docs/adr/0003-memory-markdown-and-injection.md), [0007](../docs/adr/0007-dated-diary-capped-recall-memory-writer.md), [0008](../docs/adr/0008-diary-append-notes-compact-on-cap.md), [0009](../docs/adr/0009-member-profile-crosses-chats.md).

## Shape

| Store | Role | Grain | Scope |
|-------|------|-------|-------|
| **Member Profile** | Who the person is: address form, grammatical gender, life context, goals, self-named triggers, boundaries, coping that worked, dated commitments | One per member | **Follows the member across chats** |
| **Chat Profile** | How this group works: tone, manners, lore, running jokes, who-is-who | One per chat | Chat |
| **Diary** | Continuity: how the day went, what is still open | One dated entry per Day, built from appended notes | Chat |

All three hold free-form markdown prose (idea: editable prose, not rigid CRM columns).

The Member Profile is the person; the Chat Profile is the room. A fact about Серёга belongs in his Member Profile even if he said it here; «в этом чате шутят про баню» belongs to the chat.

The Diary is **dated entries**, not one growing blob. Within a Day the writer **appends** — earlier notes are never rewritten, so what was recorded this morning still reads the same tonight ([ADR 0008](../docs/adr/0008-diary-append-notes-compact-on-cap.md)). A Day is rewritten only when it grows past its cap, and only that Day.

## Injection (token budget)

Every agent turn:

1. **Speaker's Member Profile** (full, capped)
2. **Roster line** — name, address form, gender for the other Checklist members, so nobody is misnamed or misgendered
3. **Capped Chat Profile**
4. **Diary digest** — the last few days of entries
5. **Older Diary** only via recall, never in full

Every other member's *full* Profile is **not** injected — the speaker's is ([ADR 0009](../docs/adr/0009-member-profile-crosses-chats.md)).

Empty slice → inject **nothing** for it (no “(no memory yet)” filler). Injected Diary material **carries dates** so Sobri can say *when*.

Starting budgets — defaults to tune, not locked numbers (Phase 3):

| Slice | Budget |
|-------|--------|
| Recent messages (Session history) | last 20–50 messages |
| Speaker's Member Profile | 150–300 tokens |
| Roster line | ~15 tokens per other member |
| Chat Profile | 100–200 tokens |
| Diary digest | 300–600 tokens (last 3–7 days) |
| Recall result | ≤900 tokens |

Digest is **derived** from recent entries, not stored as a third document ([ADR 0007](../docs/adr/0007-dated-diary-capped-recall-memory-writer.md)).

Profile over cap → must compress on write. Nothing may be stored that injection would then have to truncate.

**Reminder and Deadline turns get no Diary digest and no recall.** Those turns speak to the whole group and nobody asked them a question; the Day Summary is facts-only and stays that way.

## Recall

Recall answers a **question**; it does not open the archive:

- Takes a query, optionally a period
- Returns a **small capped set** of short dated notes (≈3–5) — never the whole Diary
- Returns the matched passage, not an entry truncated from the top
- Notes carry dates so Sobri can say *when*
- Nothing found → say so plainly; never improvise a memory

Recall is chat-scoped: it reads this chat's Diary. A member's durable facts do not need recall — they are already injected.

Sobri cannot search for what it does not know exists, so the Chat Profile carries **lore pointers**: one short line per durable topic with a first-mention date, enough for Sobri to know an older thread is there and aim a query at it.

## What Sobri remembers

Save what likely helps future support, belongs to the person who said it (or is plainly shared), and has an obvious purpose.

**Keep — Member Profile:**

- Name, nickname, preferred form of address, **grammatical gender**
- Goals, and how a goal changed
- Self-named triggers — the member's own words, at the member's own level of specificity, never abstracted into a category
- Coping strategies that actually worked for that person
- Boundaries — about audience («не обсуждать это при всех»), about topic («не спрашивай про это»), about fuss («не надо праздновать»)
- Life context they volunteered: work, family, city, what they're into
- Dated commitments in their life — «суд 14-го», «собеседование в четверг», день рождения — and Sobri's own open promises («спросить завтра»)
- Facts about the member's own family and work, including a family member's situation the member raised themselves

**Keep — Chat Profile:**

- Group tone and manners the chat taught Sobri
- Running jokes and shared references
- Who-is-who: how members relate, when they said so themselves
- Lore pointers to older Diary threads

**Never save automatically:**

- Verbatim emotional messages — store the fact-shape, not the feeling-shape
- Sobri's own inferred "patterns" about a person
- One-off episode detail that is neither a running joke, a boundary, nor a commitment
- What one member reports about another member's status or business — that belongs to that person, and the ledger already owns their statuses
- Facts about people outside the chat that are not the member's own life
- Diagnoses or medical interpretation
- Social connections inferred from who replies to whom, rather than stated

**Never in memory prose at all:** Check-ins, statuses, streaks, Grace Token, settings, Checklist, sober-day counts, milestones, Character face. Those are ledger/settings state read through tools — memory holds meaning, the ledger holds facts ([agent.md](agent.md) conflict rule).

Memory prose is written as prose, never as `ключ: значение` labels — a case file reads back as a case file.

## Voicing

Memory is stored in full; **what may be said is narrower than what is known**. Because a Member Profile crosses chats, this layer is what prevents disclosure ([ADR 0009](../docs/adr/0009-member-profile-crosses-chats.md)) — it is not optional polish.

- **Only where they opened it.** A topic may be voiced in a chat only if that person has surfaced it there themselves. What Серёга said about his triggers in one group does not exist in another until he raises it.
- **Only to them.** A member's material is voiced to that member. Someone else asks — deflect to the person: «Про Лёху пусть Лёха сам».
- **Not on a slip.** A member reports a slip → no memory is voiced at all. Presence and the ledger only. Any memory line next to a slip reads as reproach however warm the tone.
- **Coping only when asked.** Advice replayed unasked is the most irritating thing a friend does.
- **No goal next to a count.** Never «ты говорил про 90 дней» beside a streak number.
- **No patterns.** Sobri never states a frequency or pattern claim about a person — not from memory, not synthesised live from the digest. Ledger stats on request stay allowed.
- **Fuzzy time.** Dates ground Sobri, they do not reach the chat: «на прошлой неделе», «пару дней назад», «давно» — never «12 июля».
- **One reference per message**, never a list, and never re-raise a memory the chat did not pick up.
- **Not unprompted.** Surface a memory when the person raised the topic, asked something that needs it, or Sobri promised to ask. Otherwise stay quiet.
- **Own words, not stored vocabulary.** Restate; do not read the note aloud.

Asked directly «что ты про меня помнишь?» — answer briefly and plainly. A refusal reads worse than a short answer; a dump reads worse than both.

## Memory writer

Extraction and refactor are a **separate pass from the reply** — different job, different voice:

- The reply persona is warm and fast; the writer is terse and skeptical
- Writer sees the recent exchange, the speaker's Member Profile, the Chat Profile, and **today's Diary notes** — not the whole chat, not older days
- Writer emits a short set of edits (often none), not free narration — edit shape lives on the memory board
- Within a Day the writer **appends** a note; it never rewrites an earlier one ([ADR 0008](../docs/adr/0008-diary-append-notes-compact-on-cap.md))
- Writes about Sobri in the third person and gender-neutral — «открыто: спросить у Ани», never «я обещала», or the next Character face voices the wrong ending
- Runs after the answer, on Session close ([session.md](session.md)) — never blocks a reply
- Skipped entirely when the burst contained no member speech
- This is the **sole** automatic write path; there are no mid-Session memory write tools

## Forgetting

- **Superseded facts replace, they do not accumulate.** A changed goal rewrites the goal line; the change itself is Diary material, dated. One topic, one line.
- **Spent commitments come out.** A date that has passed and been asked about stops being live material.
- **Diary ages naturally.** Older days fall out of the digest; recall ranks recent first. No decay machinery.
- **«Забудь это» means removal.** The material is taken out of the Member Profile, out of today's entry, and out of older Diary entries — not hidden, not flagged, removed. Nothing is recorded about the request, because a note saying «не вспоминать про X» is still keeping X. If the person raises it again later it may be saved again, exactly as a friend would.

A forget request is the **one** case where Sobri talks about memory: «Ок, забыли». Short, no mechanism, no «удалила из базы».

## Corrections

User corrects behavior/names in chat → that exchange stays in Session context; the Memory writer may update Profiles / today's Diary on close, or discard (joke, one-off, conflicts with fairness rules).

Fluency: no dossier dump; no persistence narration («я сохранил(а)»); no asking permission to remember every ordinary thing.

## Character and Diary

Character face is a durable chat setting, not Diary prose. Face set/change leaves **no** Diary mark ([character.md](character.md)). Memory content is face-independent — the same facts in a different register is what "one continuous person" means.

## Privacy

- The **Member Profile crosses chats** — deliberately, with the voicing rules above as the safeguard ([ADR 0009](../docs/adr/0009-member-profile-crosses-chats.md))
- **Chat Profile and Diary never leave their chat**
- Care with facts about one member when another asks — see Voicing
- Do not invent private biography
- Third-party facts that are not the member's own life are not stored

## MVP scope

Member Profile + Chat Profile + dated Diary, all free-form prose. Deliberately rejected for now: loading every member's Profile on each turn, replacing free-form prose with structured summary fields, a queryable store of upcoming dates (dated commitments stay prose), and Character marks in Diary.
