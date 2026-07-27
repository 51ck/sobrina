# Sobri

Telegram group sobriety companion: conversational Check-ins, Reminder + Deadline Days, Grace Token, chat memory, agentic Sessions. Selectable **Character** faces (voice/gender) under one continuous person.

## Language

**Check-in**:
One member’s recorded status for one calendar date in a chat. Stored as `sober` | `minor_slip` | `major_slip`.
_Avoid_: window, poll, check-in day (as the record); missed/absent as a first-class status
_RU_: отметка · action: отметиться · speech: трезв / оступился

**Day**:
A calendar date in the chat’s timezone identifying one evening’s ledger; accumulates Check-ins; closes at the Deadline (which may be next morning). Keyed to the Reminder cycle’s evening date when Deadline crosses midnight.
_Avoid_: window, Check-in Day; using Deadline’s clock date as the Day key
_RU_: день

**Grace Token**:
A per-member shield (cap 1). Earned when sober Streak reaches N Days (chat setting, default 3). Spent on explicit slip or Deadline silence → `minor_slip`. No token → `major_slip`. Late sober fix refunds a token spent by that Check-in.
_Avoid_: invisible grace threshold gate; stacking tokens; mute to save token
_RU_: заморозка

**Reminder**:
Scheduled prompt to Check-in, set via group `/settings`.
_RU_: напоминание

**Deadline**:
Scheduled close of the Day; auto-slip for silent Checklist members; then Day Summary. May fall next clock morning; Day key stays evening/Reminder date.
_RU_: дедлайн · «время закрытия дня»

**Day resolution**:
Which Day a Check-in targets when speech is ambiguous: explicit day → open Day → fixable previous Day → current/upcoming; Sobri asks if unclear.

**Late fix**:
Correcting a Check-in after Deadline until the chat’s next Reminder. Sober correction refunds a spent Grace Token.

**Checklist**:
Tracked members in a chat. Only they get Deadline auto-slip and streak accounting. Self join/leave; admin can remove; Reminder button or conversational Check-in joins and records.
_Avoid_: Roster as primary term; nightly ad-hoc subset
_RU_: список

**Streak**:
Current consecutive sober Days for a member (`minor_slip` non-counting, non-breaking). Derived on read.
_RU_: серия (трезвости)

**Antistreak**:
Current consecutive slip Days. Computed under the hood; do not lead with it unless asked or full stats requested.
_RU_: антисерия · «серия срывов»

**Longest Streak**:
All-time best sober Streak for a member.
_RU_: лучшая серия · рекорд

**Full stats**:
Read bundle for a Checklist member: Streak, Antistreak, Longest Streak, Grace Token, totals. Not dumped unsolicited.

**Session**:
One in-flight agentic conversation runtime per chat. Idle-timeout close; turns serialized. Distinct from Day.
_Avoid_: equating with Day or Reminder→Deadline span
_RU_: сессия (mostly internal)

**Member Profile**:
Free-form markdown about one person — address form, grammatical gender, life context, goals, self-named triggers, boundaries, coping that worked, dated commitments. Keyed by member and **carried across every chat** they share with Sobri; the speaker's is injected each turn, others appear only as a roster line. What may be *said* from it is narrower than what is stored — see Voicing.
_Avoid_: per-chat copies of the same person; loading every member's Profile each turn; chat-level material (tone, jokes, lore) living here
_RU_: профиль участника

**Chat Profile**:
Stable free-form markdown about how one group works: tone, manners, running jokes, who-is-who, lore pointers. Chat-scoped, never leaves the chat.
_Avoid_: person facts living here instead of the Member Profile
_RU_: профиль чата

**Diary**:
Chat-scoped continuity prose stored as one dated entry per Day, built from **appended notes** — the writer adds a note per Session close and never rewrites an earlier one. Rewritten only by compaction, and only for the Day that went over cap. Digest of the last few days injected each turn; older entries only via capped recall.
_Avoid_: one growing Diary blob; rewriting the whole day on every close; injecting the full Diary; Character face marks in Diary
_RU_: дневник

**Voicing**:
The rules limiting what Sobri may *say* from memory, as distinct from what it stores: only in a chat where that person raised the topic, only to that person, nothing on a slip turn, fuzzy time, no pattern claims, one reference per message. Load-bearing for privacy because the Member Profile crosses chats.
_Avoid_: treating storage scope as the privacy boundary; reading stored prose aloud

**Memory writer**:
The pass that decides what to store — separate prompt and structured output from the reply persona, run after the answer on Session close. Sole automatic write path for Member Profile, Chat Profile and Diary. Appends a Diary note rather than rewriting the Day. Writes meaning (preferences, goals, self-named triggers, boundaries, commitments), never ledger facts, Character face, or third-party data. Writes about Sobri in the third person so any Character face can voice it.
_Avoid_: the replying agent doing extraction inline; mid-Session memory write tools; storing statuses/streaks as prose; `ключ: значение` label prose

**Day Summary**:
Post after Deadline: heroes and support; soft line if quiet; no Antistreak scoreboard.
_RU_: итог дня

**askWithOptions**:
Channel-agnostic closed choice (buttons). Caption length limited. Reminder defaults to Красавчик / Оступился unless special chrome is truly needed. Free text still wins for Check-in intent.

**Sobri**:
The agent person in the group — continuous self across faces; character, memory, conversational Check-ins; not a timed poll form. Product name for the companion. Faces are voice/gender overlays, not other people.
_Avoid_: Sobrina as the agent person; treating a face as a separate kinship identity
_RU_: Собри

**Character**:
Closed catalog of selectable faces for Sobri in a chat. One Character per chat; admins choose (force-choose, no silent default). Ids: `pan` | `artemis` | `apollo` | `hestia`. Code names (admin title / RU): Пан / Артемида / Аполлон / Гестия. Archetypes are voice and gender — not kinship self-claims (agent never says “I’m your brother/sister”).
_Avoid_: custom/user-authored faces; per-member Character; silent default face; kinship self-claim in product copy
_RU_: персонаж · лица: Пан / Артемида / Аполлон / Гестия
