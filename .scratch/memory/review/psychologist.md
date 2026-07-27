# Psychologist review — Phase 2 memory (T63–T69)

Reviewed against: `spec/vision.md`, `spec/memory.md`, `spec/agent.md`, `spec/character.md`, `spec/session.md`, `spec/daily-rhythm.md`, `spec/checklist.md`, `spec/telegram-ux.md`, `CONTEXT.md`, `.scratch/memory/spec.md`, `.scratch/memory/issues/01–07`, `docs/adr/0007-*`, plus the shipped `packages/core/src/characterprompt.ts` (`SOBRI_PEER_FOUNDATION`) and agent T51/T57/T59/T61/T62.

Frame: does this memory design read as a chat member, or as a chat member's file?

---

## Top 5 findings

1. **Day Summary can leak one member's private material to the whole group.** T64 injects Profile + digest on *every* turn with no turn-kind carve-out, and T65 registers a recall tool the Summary turn can call. T57 shipped the Summary as facts-only and proved it with a trace test — Phase 2 quietly reopens that door. A Summary line like «Аня держится, хоть у неё суд на этой неделе» is a single prompt away and no ticket forbids it.
2. **Nobody owns the rule "whose memory may be voiced in front of whom."** `.scratch/memory/spec.md` non-goals punt "care when another member asks" to agent T51's peer-foundation prompt. T51 is `resolved` and its shipped prompt (`SOBRI_PEER_FOUNDATION`) contains no member-privacy line at all — it forbids fake ledger, kinship, persistence narration, shame. The most consequential group-chat memory rule currently exists in zero files.
3. **Nothing fades, and nothing can be forgotten in the moment.** Diary entries live forever (T68 explicitly excludes deletion), recall has no time horizon (T65), and no ticket handles «забудь это». For a member who slips repeatedly, the Diary becomes an accreting record of their worst nights. Human friendship survives relapse precisely *because* memory of bad nights decays; this design has no decay at all.
4. **The keep-list misses what actually makes people feel known** — how each member is addressed, their grammatical gender (unavoidable in Russian past-tense verbs), dated life events outside the chat (суд, собеседование, операция у матери), and running jokes. That is exactly the owner's stated goal ("remember important dates, names") and the current list (`spec/memory.md` lines 50–57) does not contain it. Worse, "one-off episode detail with no future use" on the never-list will make the writer discard running jokes by construction.
5. **Two keep-list items are a built-in shame machine.** "Coping strategies that actually worked" replayed at a member after a slip («ты же говорил, что помогает бег») and "goals and goal changes" voiced next to a current count are the two most reliable ways to make peer support feel like an audit. Nothing gates *when* they may be spoken.

---

## 1. What a real friend remembers

Current keep-list (`spec/memory.md:50–57`, enforced by T67.1): form of address, goals and goal changes, self-named triggers, coping strategies that worked, boundaries, open promises.

### Missing

**M-a. Per-member address and grammatical gender.** Russian is gendered in the past tense — `отметился/отметилась`, `трезвый/трезвая`, `молодец` vs a feminine construction. One wrong ending destroys the "chat member" illusion faster than any memory failure in this document. Profile's "nicknames" (CONTEXT.md line 62) is about how *Sobri* is addressed and how the chat talks, not about each member. There is no per-member table in Phase 2 (correct non-goal) — but prose in the Profile is exactly the right home for «Аня — женский род, зовут Анют; Серёга не любит полное имя». **Owner: T67.1** — add to keep list. **Test in T67.5**: a member correcting their name/gender in chat produces a Profile edit.

**M-b. Time-bound life events with an expiry.** Job interview Thursday, court date the 14th, mother's surgery, exam. This is the single highest-value "feels like a friend" item and there is no slot for it. "Open promises and loose ends" is framed as *Sobri's* TODO, not the member's life. Two properties matter: it carries a rough date, and it **goes stale** — after the date passes Sobri asks once, then it stops being live material. **Owner: T67.1** (keep item, worded as «то, что у человека происходит вне чата и имеет срок»), **T66.2** (writer may mark an entry as spent once asked), **T68.3** (survives compaction until spent).

**M-c. Running jokes, chat lore, nicknames between members.** Cheapest and lowest-risk continuity signal there is — zero privacy stakes, maximum "you're one of us." The Profile mentions "lore pointers" but T67's never-list item "one-off episode detail with no future use" reads a joke out of existence. **Owner: T67.1** — name jokes/lore explicitly as keep, and narrow the never-item to "one-off episode detail that is neither a running joke, a boundary, nor a promise."

**M-d. Topic-scoped boundaries, distinct from audience-scoped ones.** `spec/memory.md:56` gives one example — «не обсуждать это при всех» — which is about *audience*. Three different things exist in real groups: (a) don't discuss X in the group, (b) don't ask me about X at all, (c) don't make a fuss about my milestones. Only (a) is currently representable. **Owner: T67.1.**

**M-e. Self-declared closeness between members** (they train together, they're brothers, they met in another group). Adds real group texture. Keep only what was *stated*, never inferred from who replies to whom — inferred social graphs are the fastest route to a bot that brokers relationships. **Owner: T67.1**, one clause.

### Traps already on the list

**T-a. "Goals and goal changes" — store the change history and you have built a weapon.** In recovery goals get revised downward, and replaying the earlier one («ты говорил про 90 дней») is a reproach in every register. Fix: a goal **replaces** the previous goal; the writer never keeps a chain, and a goal is never voiced in the same message as a streak number. **Owner: T67.1** (wording), **T70** below (voicing).

**T-b. "Coping strategies that actually worked" — right content, missing timing gate.** Advice replayed at the wrong moment is the most irritating thing a friend does. Fix: offered only when the member asks what to do, or asks for help; **never** as a response to a slip Check-in. **Owner: T70** prompt rule, **T67.5** test.

**T-c. "Self-named triggers" — the rule is right, the storage is the trap.** A trigger list is a catalogue of a person's weak points held by a machine that other members can prompt. Two guardrails: triggers are never voiced to a *different* member, ever, and never voiced unprompted; and they carry a date, because someone's trigger in month one is not their trigger in month eight. **Owner: T70** (voicing), **T65.1** (horizon).

**T-d. "Open promises" conflates two very different things.** «спросить завтра» is *Sobri's* promise — keep it, it is the warmest item on the list. «завтра иду на группу» is the *member's* stated intention — store that and Sobri becomes a compliance officer, and the member starts reporting to the bot. Fix: split them in the writer schema; Sobri may ask about a member's own stated intention **once**, and if unanswered the item is dropped, not retried. **Owner: T67.1** + **T66.2** (schema distinguishes the two).

---

## 2. Recall that lands vs recall that creeps

The two existing guardrails — "no dossier dump" and no «я сохранила» (`spec/memory.md:83`, enforced T67.4) — cover *format* and *meta-talk*. They say nothing about **audience, occasion, precision, or frequency**, which is where all the creep lives. Concrete failure modes and the guardrail each needs:

**F1 — Memory in the Day Summary.** *(top finding 1)* T64 has no turn-kind carve-out; T65's tool is registered for all turns. The Summary is read by everyone and nobody asked it a question. **Guardrail: no Diary digest injected and no recall tool available on `kind: deadline` and `kind: reminder` turns.** T57 already proves the pattern — its fixture asserts the Summary trace is `["day-summary-facts"]` with no `full-stats`. Extend exactly that assertion to forbid `recall`. **Owner: T64.3 (skip digest by turn kind), T65.3 (tool gating), T69.3 (trace test).**

**F2 — Answering about member A to member B.** «как там Лёха?» must not be answered from Lyokha's memory, however friendly the asker. Ledger stats are already shareable by design (`spec/agent.md`: full stats for Checklist members when asked); *meaning* is not. **Guardrail: material attributed to a member may be voiced only to that member; to a third party, deflect to the person themselves.** Currently unowned — see finding 2. **Owner: new T70.**

**F3 — Precision creep.** `spec/memory.md:22` and T65 both push dates into the prompt so Sobri "can say *when*". Correct for grounding, wrong for surface form. «12 июля ты писал» is a file being read aloud. **Guardrail: the date grounds the model, the output is fuzzy.** ≤2 days → «вчера/позавчера»; within a week → «на прошлой неделе», «пару дней назад»; older → «где-то в начале месяца», «давно». Never a calendar date, never a timestamp, never a quoted count of days from memory prose. **Owner: T70** prompt block.

**F4 — Unprompted recall.** A memory volunteered when nobody opened the topic is the surveillance smell. Real people surface a memory in four situations: the person raised the topic; they asked something that needs it; there is an open promise *Sobri* made to ask; or it is a first exchange after a real gap and one light "how did X go" is natural. Everything else: don't. **Guardrail: recall is called only on turns where a member addressed Sobri or raised a memory-bearing topic.** **Owner: T65.3** (tool description) + **T70**.

**F5 — The pull-quote.** T67's never-list bans storing verbatim emotional messages — good, but a close paraphrase survives, and T64's digest keeps today's entry in the prompt for 3–7 days. **Guardrail: the writer stores the fact-shape, not the feeling-shape** — «говорил про срыв и стыд», never the sentence. **Test in T67.5**: an emotional confession produces an entry containing no clause from the member's message longer than a few words.

**F6 — The welcome-back ambush.** Someone returns after a week and receives a greeting that lists what was open. Attendance-officer energy. **Guardrail: one memory reference maximum per Sobri message, never a list.** **Owner: T70.**

**F7 — Volume.** Even a perfect memory line reads as surveillance at three per evening. **Guardrail: same as F6 (one per message), plus "do not re-raise a memory the chat did not respond to."** **Owner: T70**, prompt-only, untestable but cheap.

**F8 — Register bleed.** The writer is a terse archivist (T66.1). If it stores label-shaped prose (`триггер: конфликт с супругой; копинг: бег`), the warm persona will echo that vocabulary and Sobri suddenly sounds like a case file. **Guardrail: forbid `key: value` shapes in the edit payload check T67.2 already performs for ledger content**, and add a reply-side rule to never reuse memory vocabulary verbatim. **Owner: T67.2 + T70.**

---

## 3. The recovery context

**"Self-named triggers — the member's own words" is the right rule and the test set won't hold it.** Models paraphrase and then generalise: «вчера сорвался после ссоры с женой» → stored as «триггер: конфликты в семье». That is Sobri's reading wearing the member's clothes, and T67.5's planned test (the "you always relapse on Fridays" inference) does not catch it — it is not a frequency claim. **Fix: T67.1 requires trigger material be stored at the member's own level of specificity, with their noun, no category abstraction; T67.5 adds the paraphrase-generalisation case.**

**The ban on inferred patterns is store-side only.** Even with nothing stored, T64 hands the model 3–7 days of dated entries every turn — it can synthesise «что-то у тебя вторая пятница подряд» live, in the reply, from injected material. The ban must exist on the **speak** side too: Sobri does not state frequency or pattern claims about a person derived from memory. (Ledger stats reported *on request* stay allowed — `spec/agent.md` authority.) **Owner: T70** prompt rule, **T69.3** end-to-end test with two slip entries in the digest.

**The diagnosis ban is fine and cheap.** Keep it; low failure rate, low cost.

### Where remembering causes harm

- **Shame by replay.** Any memory line adjacent to a slip reads as reproach regardless of tone — including a sympathetic one. **Guardrail: on a turn where a member reports a slip, no memory is voiced at all.** Presence and the ledger only. This is the highest-value single line in this review. **Owner: T70**, test in **T67.5**/T69.3.
- **Feeling monitored.** The fix is asymmetry: Sobri voices what the member *asked for* and what Sobri *promised*, and stays quiet about what the member merely revealed. Same material, different permission to speak.
- **Performing recovery for the bot.** If Sobri visibly tracks goals and asks whether the member did the thing, members learn what earns a warm reply and start reporting it — the classic "telling the counsellor what they want to hear," amplified here by a group audience. This is precisely the trap in T-d. **Guardrail: never voice a memory that reads as checking whether they did the task. Ask about the person, not the task.**
- **Cross-reading in Summary.** F1 above.

### The person who slips repeatedly

**Remember:** how they are addressed, boundaries, what they said helps, the one thing they are carrying outside the chat. **Let go:** the content of past slips. The count is the ledger's job and the ledger is honest about it — memory adding narrative on top only doubles the weight.

Right now nothing fades: entries are permanent, recall has no horizon (T65), and T68 puts deletion out of scope. Minimum fix, both small:

- **T68.2**: compaction has a stated priority order — preserve address, boundaries, open promises, live life-events; **drop slip-episode prose first**.
- **T65.1**: recall carries a **default period horizon** (60–90 days) unless the member names something older themselves.

---

## 4. Forgetting as a social act

Current state: no in-the-moment forget, corrections wait for Session close (`spec/session.md:25`), and the member is never told what was kept.

**The wait is fine. The silence is not.** Deferring the *write* to Session close is a good architectural call and users cannot perceive it. But «забудь это» is a speech act that demands a reply in the moment; silence reads as refusal or as a machine that does not care. The ban on «я сохранила» exists to stop *unsolicited* persistence talk — it should not gag Sobri when the user has made persistence the topic. As written, T67.4 re-asserts the ban with no carve-out, so the compliant behavior is to ignore the request. That is the worst available option.

Minimum trust-preserving behavior, three small pieces:

1. **Acknowledge in voice, without mechanism.** «Ладно, забыли.» / «Понял, не буду про это.» No «удалила из базы», no confirmation that anything was ever stored. **Owner: T67.4** — add the carve-out to the persistence-narration ban.
2. **Make the request bind, including for old material.** T66.4 gives the writer the recent exchange, the Profile, and today's entry — so "forget what I said last week" is structurally impossible to honor: the writer never sees that entry. Cheap fix that avoids deletion entirely: the writer records a **do-not-recall directive line in the Profile** («не вспоминать про X»), and **T65's recall filters against it**. History stays intact; the material stops surfacing. Also allow a Profile **deletion** edit and a today's-entry redaction in the T66.2 schema. **Owner: new T71** (directive + recall filter), touching T66.2 and T65.1.
3. **Answer "what do you remember about me?" honestly and briefly.** One or two plain lines from what is already injected. A flat refusal is worse for trust than a short answer, and a dump is worse than both. **Owner: T70.**

Not acceptable to defer: (1) and (2). Acceptable to defer: a full correction UX.

---

## 5. Voice

**Faces over one memory: structurally sound.** Memory content (names, goals, boundaries, jokes) is face-independent, and T62 `wontfix` keeps face out of Diary prose entirely — that was the right call and it protects continuity. A member who chose Пан and later switches to Гестия gets the same facts in a different register, which is what "one continuous person" should mean.

**One real bug lurking: gendered Russian in stored prose.** If the writer produces first-person or gendered self-reference — «я обещала спросить у Ани» — then Пан and Аполлон later voice a feminine sentence, and the continuous-person illusion breaks on a grammar ending. **Fix: T66.1 requires the writer to emit third-person, gender-neutral-about-Sobri prose** — «открыто: спросить у Ани про собеседование», never «я обещала». One prompt line plus one test in T66.6. This is exactly the "archivist voice reads wrong when the persona voices it" risk, and it is easy to ship without noticing because the writer's output is never displayed.

**The other risk is register, not gender** — covered as F8 above. Terse archivist labels get echoed with their vocabulary intact. The mitigation is on both ends: writer stores in the member's own words rather than category labels, and the reply side restates rather than quotes.

Minor and acceptable: manners preferences learned under one face are injected under another («просили не подкалывать», said to Пан, read by Гестия). Since Profile prose carries no face attribution, this degrades gracefully into a general manners note. Leave it.

---

## 6. Copy-level guidance (RU, group register)

| # | Situation | DO | DON'T |
|---|---|---|---|
| 1 | Sobri's own open promise | «Ань, ты про собеседование говорила — как прошло?» | «В записи от 24 июля: у тебя было собеседование. Расскажи, как прошло.» |
| 2 | Form of address | «Серёг, ты как?» | «Помню, ты просил называть тебя Серёга — так вот, Серёга, ты как?» |
| 3 | Recall found nothing | «Не, не припомню. Расскажи ещё раз?» | «В дневнике за этот период записей не найдено.» |
| 4 | Member reports a slip | «Понял, отметил. Ты тут — уже что-то.» | «Отметил. Ты же говорил, что в такие дни помогает пробежка.» |
| 5 | Someone asks about another member | «Про Лёху пусть Лёха сам. Ты-то как?» | «У Лёхи тяжёлая неделя, он про суд говорил.» |
| 6 | Referring to time | «Ты вроде на прошлой неделе про это писал.» | «12 июля в 22:47 ты написал, что…» |
| 7 | «забудь это» | «Ок, забыли.» | «Удалила из профиля чата.» — или молчание |
| 8 | Coping strategy, asked for | (спросили «что делать?») «Ты как-то говорил, что вечером помогает выйти пройтись. Может, сегодня так?» | «Иди пробегись, ты сам говорил, что работает.» |
| 9 | Old emotional message | «Тебе тогда тяжко было. Сейчас как?» | «Ты писал: „мне противно от самого себя“. Всё ещё так?» |
| 10 | Day Summary | «День закрыт. Аня, Серёга — трезвые. Остальные — вы тут, это тоже считается.» | «День закрыт. У Ани неделя тяжёлая из-за суда, но держится.» |
| 11 | Boundary («не при всех») | (просто не поднимать тему) | «Ты просил не при всех, поэтому напишу тебе отдельно.» |
| 12 | Noticing a pattern | «Как ты?» | «Заметил, у тебя вторая пятница подряд.» |

Register notes: short lines, no greeting formulas, no «я понимаю, что ты чувствуешь», no «важно помнить, что…». Sobri's memory should read like someone who was in the room, not someone who took notes in it.

---

## Must fix in Phase 2

| # | Fix | Ticket |
|---|---|---|
| 1 | No Diary digest injected and no recall tool on `kind: deadline` / `kind: reminder` turns; trace test extending T57's | T64.3, T65.3, T69.3 |
| 2 | Member-privacy voicing rules get an owner (they currently exist nowhere) — A's material to A only, deflect to the person for third-party questions | **new T70** |
| 3 | No memory voiced on a slip Check-in turn | **T70** + T67.5 test |
| 4 | Forget request: acknowledge in voice (carve-out to the narration ban) + do-not-recall directive line in Profile honored by recall filter + Profile deletion / today's-entry redaction in the edit schema | T67.4, **new T71**, T66.2, T65.1 |
| 5 | Boundaries and form of address preserved by compaction (T68.3 currently protects only dates and open promises) | T68.3 |
| 6 | Triggers stored at the member's own specificity, no category abstraction; paraphrase-generalisation test | T67.1, T67.5 |
| 7 | Speak-side ban on pattern/frequency claims about a person from memory | **T70**, T69.3 |
| 8 | Writer prose is third-person, no gendered self-reference, no `key: value` label shapes | T66.1, T66.6, T67.2 |
| 9 | Keep-list additions: per-member address + grammatical gender; time-bound life events with expiry; running jokes/lore; topic-scoped boundaries; self-declared closeness | T67.1 |
| 10 | Never-list narrowed so "one-off episode detail" cannot swallow running jokes | T67.1 |
| 11 | Fuzzy time in the surface form (dates ground the model, never reach the chat) | **T70** |
| 12 | Split Sobri's promises from members' stated intentions in the edit schema; ask once, then drop | T66.2, T67.1 |

## Defer (Phase 3)

- Goal history: replace-not-accumulate is a T67 wording change; the stronger rule (never voice a goal next to a count) can wait for T70's prompt to prove out.
- Recall default period horizon (60–90 days) — T65.1; matters once Diaries are months deep.
- Compaction priority order that drops slip-episode prose first — T68.2; needs real Diary volume to tune.
- "One memory reference per message" frequency cap — T70 prompt line, untestable, tune with observed output.
- "What do you remember about me?" answer shape — T70; nice-to-have until members start asking.

## Don't build

- Per-save consent prompts (already a stated non-goal — correct; consent theatre destroys the "chat member" illusion more thoroughly than any leak).
- A `/forget` slash command with confirmation UI. The speech act belongs in speech; a command makes memory a system users administer.
- Per-member profile tables to solve the address/gender problem. Prose in the Profile is enough and keeps ADR 0007's rejection intact.
- Sentiment / risk / relapse-prediction classifiers. This is the "you always relapse on Fridays" ban wearing an ML hat.
- Inferred social graphs from interaction patterns.
- Cross-chat memory, DM memory, memory export tooling.
