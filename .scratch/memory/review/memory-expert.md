# Memory design review — Phase 2 board (T63–T69)

Reviewer brief: memory systems (what to remember, when, how long, when to forget), judged against the owner's stated goal — *"make the agent act fluently as a person and chat member — it can remember important dates, names, find a way to help the user."*

Read: `spec/memory.md`, `.scratch/memory/spec.md`, all 7 tickets, ADR 0003 / 0007, `spec/session.md` / `agent.md` / `vision.md` / `character.md` / `daily-rhythm.md` / `checklist.md`, `CONTEXT.md`, plus the shipped code (`packages/core/src/{session,sessionturn,turnpolicy,tools,migrate,day}.ts`, `packages/telegram/src/{inbound,identity}.ts`).

---

## Top 5 findings

1. **There is no member name anywhere in the system.** `memberId` is `tg:user:<id>` (`packages/telegram/src/identity.ts`); `wireInboundHandlers` reads `ctx.from?.id` and throws away `first_name` / `username` (`packages/telegram/src/inbound.ts:96,110`); no migration has a name column (`packages/core/src/migrate.ts`). The board's #1 goal is "remember names" and Phase 2 as specced cannot store a name it can attach to a person. Nor a **grammatical gender** — in Russian «ты сказал» vs «ты сказала» is a per-turn coin flip today, and getting it wrong once destroys the "is a person" illusion faster than forgetting anything. → **new T70, must fix.**
2. **"The recent exchange" does not exist.** T66.4 feeds the writer "the recent exchange"; T64.3 caps "Session history at the last 20–50 messages". Neither exists: `runTurn` calls `agent.generate(event.text)` on a single string (`sessionturn.ts:105-107`), and core T20's own implementation note says history "lands with agent board T52's `runTurn` wiring" — T52 shipped without it. Two of the seven tickets silently depend on an unowned component. → **new T71, must fix, blocks T64 and T66.**
3. **Nothing is forward-looking.** The keep list stores «спросить завтра» (`spec/memory.md:57`) and no reader ever surfaces it on the day it comes due. Same for every date a person mentions — суд, операция жены, собеседование, день рождения. A companion that only ever narrates the past is a log, not a chat member. → **new T73 (open threads with a due Day), must fix; cheap, doesn't touch ADR 0007.**
4. **Recall will neither fire nor match.** Fire: nothing cues the agent that older material exists — it sees Profile + last 3–7 days and cannot search for what it does not know is there. Match: naive substring over Russian free prose fails on inflection the moment the query token is itself inflected («суде» ∌ «суд»). Also T65 searches Diary only, so anything promoted to Profile is unreachable, and truncating a matched entry from its *head* can drop the very span that matched. → **T65 rework + a pointer index in T67, must fix.**
5. **There is no forgetting model at all — including no path for «забудь это».** Nothing decays, nothing is superseded, nothing is erased on request, and the writer's edit shape (T66.2) doesn't even have a "replace" or "remove" operation. In a sobriety group somebody *will* ask for something to be deleted; today the honest answer is "there is no code path". → **new T74, must fix.**

---

## 1. Remembering — the keep/never list and the flat Profile

### The keep list is a support-ritual checklist, not a person's memory

Everything on `spec/memory.md:52-57` is about the recovery job: form of address, goals, self-named triggers, coping strategies, boundaries, open promises. That list is correct and I'd keep every line of it. But it is the memory of a **case worker**, not of a friend in the chat, and the owner asked for the latter. What a person actually carries about friends in a group, and what is missing here:

| Missing | Why it matters to the stated goal |
|---|---|
| **Who is who** — name, nickname, how they're addressed, **grammatical gender** | Cannot be a chat member without it. Gender is not optional in Russian; see finding #1. |
| **Meaningful dates** — birthday, court date, surgery, interview, sober-since anniversary | The owner named this first. See §2. |
| **Relationships between members** — who brought whom, who's close, who's the group's straight man | The single strongest "this is a real group, not N parallel 1:1s" signal. |
| **Running jokes / group lore** — the phrase everyone repeats, the incident everyone references | `spec/memory.md:9` says "lore pointers" in the Profile role, but no ticket implements it and no keep-list line names it. |
| **Life context** — job, city, kids, what they're into | This is how "find a way to help" happens. "Ты же электрик, глянь" is help; "как ты справляешься с триггером" is a form. |

Actionable: **T67.1 must extend the keep list** with (a) identity per person: name/nickname, address form, gender; (b) dated commitments (handoff to T73); (c) relationships between members; (d) running jokes / recurring group references; (e) plain life context (work, family, place) *when volunteered*. Small — it's prompt text plus tests.

One item to **not** add: sober-since anniversaries and day-count milestones. Those are derivable from the ledger (`check_ins` + `streak.ts`), and putting them in memory prose directly violates `spec/memory.md:67`. If the group should get "сегодня у Кирилла 100 дней", that is a **stats read + a scheduler beat** (core T18), Phase 3, not a memory ticket. Say so explicitly in T67's never-list so the writer doesn't helpfully start counting.

### The never-list is right, with one hole

`spec/memory.md:60-64` is well judged; "Sobri's own inferred patterns" in particular is the rule most memory systems get wrong. Two additions:

- **Third-party facts** (line 63) is too blunt as written. "Facts about third parties who are not in the chat" would forbid storing «у жены операция в четверг» — which is exactly the kind of thing a friend remembers and asks about, and it's the member's *own* life, not gossip. The distinction that actually matters is **whose life it is**: a fact a member volunteers about their own family/work is the member's fact and is keepable, minimally (relation + event + date, no name needed); a fact one member reports about *another person's* private business is not. T67.3 should encode that distinction, otherwise the never-list quietly deletes half of §2's value.
- **No line about members reporting on each other.** «Он вчера опять сорвался» said by A about B is third-party-shaped but B *is* in the chat, and the ledger already owns B's status. That must be rejected as memory prose by the same T67.2 payload check that rejects ledger-shaped content.

### Is a flat chat Profile enough for N people?

Yes — but not at the specced cap, and the ADR's reasoning for the non-goal is wrong in a way worth correcting.

ADR 0007 rejects per-member profiles because they "assume 1:1 chat — Sobri is group-first". That reasoning is inverted. Per-*author-loaded* profiles assume 1:1 (you load the speaker's file each turn) — rejecting **that** is right and I'd keep it. Per-*person facts* are more necessary in a group, not less: in a 1:1 there is only one person and the Profile is trivially about them. Group-first is precisely the case that needs "кто есть кто".

The real hole is **the cap, not the shape**. `spec/memory.md:29` budgets the Profile at 100–250 tokens for the whole chat. In a 6-person accountability group, after chat-level tone/manners lines you have roughly 30 tokens ≈ 20 Russian words per person for their name, gender, address form, job, family, goal, triggers, boundaries and jokes. That is not a memory, that's a business card, and T68's trim will start deleting people.

**Fix, in T64.1 + T68.1, must fix in Phase 2, no non-goal broken:** keep exactly one Profile document (no per-member table, no per-author load — ADR 0007 stands), but make the budget a formula, not a constant:

```
profileBudget = BASE (~120 tok, chat-level: tone, manners, lore pointers)
              + PER_MEMBER (~60 tok) × active Checklist members
              capped at HARD_MAX (~600 tok)
```

and make T68's trim **per-section**, so an over-cap Profile compresses the fattest person's section rather than chopping the tail (which today would silently delete whoever was written last). Structure the document as `## <name>` sections plus one chat-level section — still free-form markdown inside each, so ADR 0003 is untouched. This is a budget formula and a trim rule; it is not a CRM table.

Also, `spec/memory.md:52` — "Preferred form of address and support style" is singular in a doc about a group. Reword to per-person.

---

## 2. Time — the missing forward slice

**Verdict: yes, Phase 2 needs it, and it is the cheapest large win on the board.** Everything in the design points backward: the Diary is one entry per *past* Day, the digest is the last 3–7 *past* days, recall searches the *past*. The keep list stores «спросить завтра» and no component ever reads it on the day it is due. A memory that can only answer "what happened" cannot do the thing the owner asked for — noticing that today is the day of the court date.

The Profile is not a workable home for this. It is capped, injected every turn, and expiring one dated line would require the writer to rewrite the whole document. Dated bullets in a Diary entry aren't either: the entry for the day the promise was *made* is out of the digest window by the time it comes due.

### Proposed T73 — open threads (minimum shape)

One table, one read, one injection slice, one edit type on the existing writer output. No new model call. No change to Profile or Diary shape, so **ADR 0007 is not overturned** — it governs Diary grain, recall caps and the separate writer pass, all of which stand. Add ADR 0008 as a refinement.

```
memory_threads(
  chat_id, id,
  member_id      NULL,            -- whose thread; NULL = the group's
  text           TEXT,            -- "суд по правам", "операция у жены"
  due_day        TEXT NULL,       -- Day key YYYY-MM-DD, from core T13 — memory never invents dates
  recurs_yearly  INTEGER 0,       -- birthdays; one column beats a re-emit hack
  state          TEXT,            -- open | done | dropped
  created_day    TEXT
)
```

- **Write** (T66.2): the writer's structured output gains `threads: [{op: add|close|drop, ...}]`, 0–2 per pass, same call, same cost. Same keep/never policy applies.
- **Read** (T64): a fourth injection slice, ~100 tokens, hard cap 5 items: threads where `state=open` **and** (`due_day` is within `[today-1, today+3]` **or** `due_day` is null and `created_day` older than 2 days). Put it **last**, closest to the user turn — this is the slice that should influence the reply. Yearly recurrence resolves to the next occurrence at read time; nothing is rewritten.
- **Expiry** (T74): a thread whose `due_day` passed by >7 days with no close auto-drops. That is the first genuine decay rule in the whole system, and it costs one WHERE clause.
- **Policy** (T67): the writer must set `due_day` only from an explicitly stated date resolved against the chat's current Day key (already available in `buildTurnContext`), never from an inference. No date → `due_day` null, which still surfaces as a loose end.

**Defer to Phase 3:** proactive messaging off a thread (Sobri opening a conversation because today is the court date) — that needs a scheduler beat and a "don't be creepy" policy, and it is a separate product decision. Phase 2's win is that when the person *does* speak that day, Sobri already knows.

**Don't build:** priority scores, reminder chains, snooze semantics, a calendar model, timezone-aware event times. Day-key granularity is enough.

---

## 3. Retrieval — recall as designed will not fire, and would not match if it did

Two independent failures. Both must be fixed in Phase 2 or T65 ships dead code.

### 3a. The agent has no reason to call it

T65.3's whole firing mechanism is a tool description. The agent sees: Profile + digest of the last 3–7 days. When a member says «помнишь, я тебе про суд рассказывал?», nothing in context contains "суд", so from the model's point of view there is nothing to recall — the honest reply is "не помню", which is *worse than silence* for a companion, and the empty-result rule (correctly) forbids improvising. An agent cannot search for what it does not know exists.

Two cheap mechanisms, both needed:

- **A pointer index in the Profile.** `spec/memory.md:9` already names "lore pointers" as a Profile role and no ticket builds it. **T67 task:** the writer maintains a `## указатели` section — one short line per durable topic with a first-mention date (`суд по правам — с 2026-03; ремонт — с 2026-05; Марина (жена) — с 2026-02`). ~15 tokens per line, maybe 10 lines. That is the always-on breadcrumb: the model now *sees* that "суд" exists somewhere older and has a date to aim recall at. This is the single highest-leverage line item in this review after the name gap.
- **A trigger rule in turn policy.** The codebase already proves this pattern works: `TOOL_AUTHORITY_POLICY` in `packages/core/src/turnpolicy.ts` reliably forces a tool call before any number. Mirror it: *«участник ссылается на прошлое, которого нет в дайджесте («помнишь», «я рассказывал», «в тот раз», «как тогда») — сначала recall, потом слова. Ничего не нашлось — так и скажи, не выдумывай.»* One `RECALL_POLICY` block, added to the default (conversational) turn kinds only — not to `reminder`/`deadline`, which have no member speech.

Fold both into T65 as T65.6 / T65.7 rather than spawning a ticket; they're prompt-sized. If they grow, split as T72.

### 3b. Substring matching over Russian prose

Straight substring/`LIKE '%q%'` will work maybe half the time, and the failures are the ones users notice. Russian inflects at the suffix, so *stored* text is fine to prefix-match — but the **query** the model writes will itself be inflected («на суде», «про жену», «работу»), and an inflected query is not a substring of the stored inflected-differently form. Plus `ё`/`е`, case, and multi-word queries.

**Cheapest adequate fix (no embeddings, no non-goal broken), T65.1:**

1. Normalize both sides: lowercase, `ё → е`, strip punctuation.
2. Tokenize the query; **truncate each token ≥5 chars to its first 5 characters** and prefix-match; tokens <5 chars match whole-word. (`суде → суд` + `суд*` matches «суд», «суда», «судом»; `работу → работ*`; `жену → жену` — 4 chars, whole word, so also add: strip a trailing vowel from 4-char tokens.)
3. Rank by count of distinct query tokens matched; tie-break newest-first (T65 already says "newest-relevant first").

This is ~30 lines of TypeScript with no dependency. It is not stemming and it will over-match short tokens — that's fine, the cap and the ranking absorb it. Document it as a known-crude matcher so Phase 3 can swap in FTS5 or embeddings without a spec fight.

### 3c. Two smaller but real bugs in T65 as written

- **T65 searches Diary only** ("Matching is over dated Diary entries"). Anything the writer promoted to the Profile — which is *by design* the durable, most-important material — is unreachable by recall. Search both; return Profile hits without a date, labelled as durable rather than dated.
- **T65.2 says "truncate each note short".** A busy day's entry can be 400+ tokens; truncating from the head can drop the exact span that matched, so recall returns 5 notes that don't visibly contain the query and the model concludes it found nothing. Return a **window around the match** (~±40 tokens), with the entry's date. Trivial change, prevents a maddening class of failure.
- Related, and it makes both problems smaller: if Diary entries are internally **bullet lists** (see §5), recall can return the matching bullet with its day's date instead of a truncated blob. Strong reason to make that change.

---

## 4. Forgetting — the model that isn't there

Correct as one line: there is currently no forgetting model at all. `spec/memory.md` has no decay, no supersession, no expiry, no erasure; T68 trims only when over cap, which is *storage pressure*, not forgetting. Diary entries live forever and are searchable forever. Three distinct problems, three different owners.

### 4a. Superseded facts (goal changed, nickname dropped, trigger no longer named)

The mechanism half-exists — the writer sees the current Profile, so it *could* rewrite a line — but nothing instructs it to, and **T66.2's edit schema is undefined in shape** ("zero or more Profile edits"). If "edit" is append-only, the Profile becomes a stratigraphy of every goal the person ever had, and T68's trim then deletes whichever layer sits at the boundary — i.e. the design's only compaction mechanism actively prefers old facts over new ones.

**Fix, T66.2 + T67.1, must fix:**

- Make a Profile edit be **the full rewritten Profile text**. The writer already sees the whole Profile and it is ≤600 tokens; a whole-document rewrite is simpler to validate than a diff language, and it is the only shape that can genuinely supersede a line in free-form markdown.
- Guard the rewrite (this is the safety that makes it acceptable): reject a rewrite that **drops more than ~40% of the previous Profile's length** in one pass, or that removes a `## <name>` section for a member still on the Checklist, unless the write is a cap-driven compaction. Log rejections. This is the anti-amnesia counterpart to T68's anti-bloat.
- Prompt rule: **«одна тема на человека — одна строка. Изменилось — перепиши строку, не добавляй вторую.»** T67's keep list already says "goals *and goal changes*", which reads as an instruction to keep both. Reword: keep the current goal; the *change* is Diary material (it's an event with a date), not a second Profile line.

### 4b. Emotionally charged material aging out

Partly emergent, partly a real hole.

- **Diary: already fine.** The digest window is 3–7 days and recall ranks newest-first, so an old bad night naturally sinks. No work needed. Do not add per-entry decay.
- **Profile: a real hole.** A self-named trigger or a boundary written in March is injected into *every turn* in December, whether or not the person still relates to it. That is the difference between a friend and a file. **Cheapest fix, zero schema, T67 + T68:** Profile lines in the personal-sensitive categories (triggers, boundaries, current goal) carry a `⟨подтв. YYYY-MM⟩` date marker; the writer is instructed to drop such a line not reconfirmed in ~90 days, and to refresh the marker when the person restates it. Costs a convention in the prompt and one line in T68.3's post-rewrite check.
- **Don't build:** sentiment scoring, emotional-intensity fields, per-fact TTL columns, decay curves. Overengineering for a group of six.

### 4c. Explicit "forget this"

This is the largest **trust** hole on the board, and it is entirely unaddressed. In an accountability group, «удали это», «не пиши про это», «это между нами» is not an edge case. Today: there are no mid-Session write tools (correct, by design), the writer *might* act at close, nothing guarantees it, nothing removes what is already in older entries, and nothing stops the same material being re-saved during the next Session.

**New T74 — forget path (must fix in Phase 2).** Four parts, all small:

1. **Writer prompt, top priority:** an explicit forget request outranks every keep rule. Remove matching material from the Profile and from today's entry; never re-save it. Place it above the keep list, not as a footnote.
2. **A durable never-save list:** `memory_forbidden(chat_id, topic, created_at)`, injected into the writer prompt every pass. Without this, the next Session re-derives the same fact from fresh conversation and it comes back — the single most damaging failure a memory system can have with a user who asked for deletion. Store a **topic phrase**, not the content: writing "never save X" is otherwise itself a way of storing X. Say that in the ticket.
3. **Older days:** run a one-off targeted delete over matching Diary entries, **reusing T65's matcher** (this is why it should land after T65). Removed spans replaced by nothing, not by a tombstone. Bounded: last 90 days, ≤50 entries touched.
4. **The one allowed ack.** `spec/memory.md:83` bans persistence narration («я сохранила»). A forget request is the exception — the user asked a direct question about memory and silence reads as refusal. A short «ок, убрала» is required. **This needs a spec edit to `spec/memory.md:83` and a matching carve-out in `SOBRI_PEER_FOUNDATION`** — flagging it because T67.4 as written would make the correct behavior a test failure.

Also fold into T74: **thread expiry** (§2) and a `state=dropped` for threads the user waves off. That is the whole "forgetting" concern in one ticket.

**Defer to Phase 3:** GDPR-shaped export/erase-everything tooling, per-member erase-my-data command, audit log of deletions. T67 already lists these out of scope, correctly.

---

## 5. Write cadence — the writer will drift, repeat, and lose material

The cadence choice (Session close, not per-message) is right and I'd keep it. The *input and edit shape* around it are where the damage is.

### 5a. Whole-entry rewrite is the core defect

T66.2: "at most one Diary entry upsert for the Day". With a 7-minute idle timeout (`SESSION_IDLE_TIMEOUT_MS`, `session.ts:29`) a chatty group closes 8–20 Sessions a day. Each close hands the writer *the latest burst* + the current entry, and asks for a replacement entry. That is summary-of-summary-of-summary: by evening, the morning's material has been through fifteen lossy re-encodings by a low-temperature model that never saw the morning. Detail loss and phrasing drift are not risks here, they are the guaranteed steady state.

**Fix, T66.2 + T68.2, must fix:** make the normal edit **append 0–2 timestamped bullets** to today's entry, never a rewrite. A full rewrite happens in exactly one place: T68's compaction, when the entry crosses its cap, and there it operates on the full day's bullets at once. Benefits: earlier bursts are byte-stable; a bad pass can add noise but cannot erase; ADR 0007's one-entry-per-Day grain is preserved exactly (the entry is still one markdown document); and §3 gets bullet-granular recall for free.

### 5b. The writer runs on Sessions with nothing in them

A Reminder wake opens a Session, posts, nobody answers, it idles closed — and the writer runs on a "conversation" consisting of Sobri's own Reminder. Every single day. It will dutifully write «Собри напомнила про отметку» into the Diary, forever, and that noise then feeds the digest and recall.

**Fix, T66.3, must fix, ~5 lines:** skip the writer pass entirely (no model call) when the closing Session contained fewer than K member messages (K≈2) or only button taps. Zero edits is already the "normal, un-penalized outcome" — this makes it free as well.

Same guard prices the cost problem nobody costed: writer input ≈ transcript (~1500) + Profile (~400) + today's entry (~300) + digest (~500) + prompt (~600) ≈ 3.3k tokens × ~15 closes/day × 30 days ≈ **1.5M input tokens per chat per month**, purely for archiving. The board rejects per-message writer calls on cost (`.scratch/memory/spec.md:43`) but never priced per-Session. Add, in the same ticket: **at most one writer pass per chat per M minutes** (M≈20); if a close arrives inside the window, defer and let the next pass see the merged burst.

### 5c. The writer cannot notice contradictions

T66.4 bounds input to "recent exchange + Profile + today's entry", so a claim contradicting last Tuesday is invisible. The fix is nearly free: **also give the writer the digest T64 already builds** (last 3–7 entries, ~500 tokens, already computed for the reply turn). That converts "cannot notice last week" into "notices this week", which covers most real contradictions. The Profile remains the durable contradiction surface for anything older.

Do **not** give the writer recall or the full archive — that turns a bounded archivist into an open-ended research agent and blows both the cost and the latency budget. Digest only. **T66.4 change, must fix, one parameter.**

### 5d. Smaller

- **Concurrency (T66.5):** reusing the per-chat mutex is right. One line, no complaint.
- **The T66→T68 gap is riskier than the ticket admits.** T66 explicitly ships over-cap, and T64 truncates at read. Between them, the Profile silently loses its tail — and since the tail is the most recently written material, it loses the *newest* facts. If the gap must exist, T64.4's truncation must be oldest-first *and* logged, so the window is visible in ops. Better: don't ship T66 to a live chat before T68.
- **Structured output validation (T66.2):** "malformed output is dropped and logged, never partially applied" is right. Add: a well-formed edit that *violates policy* (ledger-shaped content, per T67.2) must be rejected per-edit, not drop the whole payload — otherwise one bad bullet discards a good Profile rewrite.

---

## 6. Missing tickets, and what to cut

### Add (all must-fix in Phase 2 unless noted)

| ID | Ticket | Why | Size |
|---|---|---|---|
| **T70** | **Member identity: display name, address form, gender** | Blocks the owner's #1 goal. Capture `ctx.from.first_name` / `username` at inbound (`inbound.ts:96,110`), persist on `checklist_members` (+3 nullable columns — not a new table, not a CRM), inject a compact roster line into `buildTurnContext`, and let the writer overwrite the address form / gender when a member states one («меня Кирилл зовут», «я вообще-то она»). Gender defaults to unknown → the prompt must use gender-neutral constructions until known, not guess. | S |
| **T71** | **Author-tagged Session transcript buffer** | T64.3 and T66.4 both consume it; nobody builds it. RAM-only ring buffer on the Session entry (`session.ts`), last 20–50 entries as `{memberId, name, kind, text, at}`, dropped on close *after* the writer runs. Author tags are non-negotiable in a group — an untagged transcript makes every extracted fact ambiguous about whose it is. | S/M |
| **T73** | **Open threads / forward slice** | §2. One table, one writer edit type, one injection slice, one expiry rule. | M |
| **T74** | **Forget path** | §4c. Writer priority rule + durable never-save list + targeted older-day delete (reuses T65's matcher) + the one allowed ack (needs the `spec/memory.md:83` carve-out) + thread expiry. | M |

Build order becomes: **T70, T71 → T63 → T64 → T65 → T66/T67 → T68 → T73 → T74 → T69.** T70/T71 are prerequisites, not follow-ups: T66 written against an unauthored, nameless transcript will produce memory that cannot be attached to anyone, and no later ticket fixes that retroactively.

### Fold in rather than spawn

- Recall trigger policy + Profile pointer index → **T65.6/T65.7 + T67**, not a new ticket (§3a).
- Profile budget formula + per-section trim → **T64.1 + T68.1** (§1).
- Bullet-append entry shape → **T66.2 + T68.2** (§5a).

### Schema note for T63

Land `memory_threads` and `memory_forbidden` in **T63's migration now**, even though T73/T74 fill them later. One migration beats three, and the schema shape is settled by this review.

### Cut / don't build

- **Nothing on the current board should be cut.** T63–T69 are all load-bearing; T69 in particular (retiring the T59 stub contract deliberately rather than patching failures one by one) is the right instinct and `memorystub.test.ts` shows it was executed well in Phase 1.
- **Overengineering, don't:** embeddings or vector recall; per-member profile tables or per-author profile loading (correctly rejected — my §1 fix keeps one document); a separate reflection/consolidation pass over old days; importance or salience scores; per-fact TTL columns and decay curves; sentiment or emotional-intensity tagging; a relationship graph; cross-day summarization into a third archive document (T68 already excludes it — keep it excluded); per-save consent UX.

### Non-goals: which I'd keep, and the one I'd amend

Kept as-is: no embeddings; no cross-chat memory; no per-message writer call; no mid-Session write tools; no ledger state as prose; group-first; caps not locked.

**Amended, argued:** *"per-member CRM profile"* should be narrowed in `.scratch/memory/spec.md:41` to *"no per-member profile table and no per-author profile load per turn"*. Per-person **facts** — name, gender, address form, birthday, job, relationships — must be first-class in Phase 2, held as named sections in the one chat Profile plus three nullable columns on the existing `checklist_members` row. Price: one migration touching an existing table, a budget formula instead of a constant, and a per-section trim rule. ADR 0003 (free-form markdown) and ADR 0007 (dated entries, capped recall, separate writer) both stand unchanged. Without this amendment the board cannot deliver "remember names", which is the first thing the owner asked for.
