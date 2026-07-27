# T62 — Diary mark Character (Phase 2)

Status: wontfix

**Problem:** Character set/change should leave a durable Diary note for continuity without telling the chat the face switched.

**Done when:** ~~On Character set or change, Diary appends a brief Character mark (id/code name); agent does **not** narrate the switch to users; works with real Profile/Diary injection.~~

**Depends on:** ~~T61; Phase 2 Diary/Profile persistence~~

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md), [spec/character.md](../../../spec/character.md)

**Out of scope:** —

**Tasks:**

- [ ] ~~**T62.1** (Phase 2) On `setCharacter`, append Diary Character mark~~
- [ ] ~~**T62.2** (Phase 2) Digest/injection includes current Character without switch drama~~
- [ ] ~~**T62.3** (Phase 2) Tests: set/change → Diary note; no outbound "switched face" requirement~~

## Answer

**wontfix.** Character face is durable chat settings, not Diary prose. Face set/change leaves no Diary mark. Continuity of voice comes from the active Character setting + prompts ([spec/character.md](../../../spec/character.md), [spec/memory.md](../../../spec/memory.md) Character and Diary). Grill 2026-07-27.

## Comments

- Domain grill: sole Memory writer on Session close; no Character marks in Diary.
