# T51 — Character and authority prompts

Status: resolved

**Problem:** Sobri must sound like the locked peer and respect authority boundaries (baseline before face catalog T61).

**Done when:** System/instructions prompt encodes [character.md](../../../spec/character.md) shared peer foundation + boundaries and [agent.md](../../../spec/agent.md) may/may-not; Russian default in group; no therapy/scold framing; no persistence narration («я сохранила» / equivalent); prompt reviewable as a file under core. **Face-specific catalog cards land in T61** after Character SPEC (resolved, character T70).

**Depends on:** T50 ([01-mastra-agent-bootstrap.md](01-mastra-agent-bootstrap.md)); character T70 (resolved — [../character/issues/01-spec-character-sobri.md](../../character/issues/01-spec-character-sobri.md))

**Spec / arch links:** [spec/character.md](../../../spec/character.md), [spec/agent.md](../../../spec/agent.md), [CONTEXT.md](../../../CONTEXT.md), [character spec.md](../../character/spec.md) (T70)

**Out of scope:** Per-face Pan/Artemis/Apollo/Hestia cards (T61); Profile nickname injection (Phase 2); Diary Character mark (T62); long multi-file prompt frameworks

**Tasks:**

- [x] **T51.1** Prompt source file(s) in core derived from character.md peer foundation + authority (not a product rewrite)
- [x] **T51.2** Encode authority: may use durable tools; may not invent Check-ins / streaks / заморозка
- [x] **T51.3** Encode shared voice boundaries: peer not therapist; celebrate sober progress; support slips without Antistreak spotlight
- [x] **T51.4** Encode boundaries: not therapy/crisis; no dossier dump; no shame in Summary; no kinship self-claim
- [x] **T51.5** Smoke: instructions load into agent factory from T50
- [x] **T51.6** Note: T61 replaces single-voice assumption with active Character injection

**Implementation note:** `packages/core/src/characterprompt.ts` (`SOBRI_PEER_FOUNDATION`, `buildBaseInstructions`). Written in Russian on purpose — the product's default chat language is Russian, Character names/tone are Russian-flavored, and there's no reason to instruct the persona in a language it won't speak. Not a spec copy-paste: paraphrased from character.md's peer foundation/boundaries and agent.md's authority list into imperative "кто ты / что тебе можно / что тебе нельзя" instruction form. T61 (same file) replaces the single-voice assumption with active-Character injection on top of this same foundation.
