# T25 — Chat Character durable setting

Status: resolved

**Problem:** Each chat needs one persistent Character face (`unset` until admin chooses) before telegram/agent can force-choose or load voice.

**Done when:** Chat settings (or sibling column) store Character as `unset` | `pan` | `artemis` | `apollo` | `hestia`; get/set verbs with validation; default on create = `unset`; unit tests cover set/get/reject unknown id. No Telegram title sync here.

**Depends on:** T11 ([02-chat-settings-durable-verbs.md](02-chat-settings-durable-verbs.md)); character board **T70** (catalog locked in SPEC/glossary) ([../character/issues/01-spec-character-sobri.md](../../character/issues/01-spec-character-sobri.md))

**Spec / arch links:** [character spec.md](../../character/spec.md) (T70), [spec/character.md](../../../spec/character.md), [`CONTEXT.md`](../../../CONTEXT.md) (Character), [architecture.md](../../../tech/architecture.md) (chat settings)

**Out of scope:** `/settings` UI; `setChatAdministratorCustomTitle`; prompt cards (T61); Diary mark (T62); package rename (T71)

**Tasks:**

- [x] **T25.1** Migration: Character field on chat settings (`unset` + four catalog ids)
- [x] **T25.2** `getCharacter` / `setCharacter` (or settings update path) with catalog validation
- [x] **T25.3** New chat defaults to `unset`
- [x] **T25.4** Tests: set each id; reject unknown; read round-trip
- [x] **T25.5** Expose Character on settings get used by T24 tools / telegram (no title side effects)

**Implementation note:** `packages/core/src/character.ts` + migration `007` in `migrate.ts` (`ALTER TABLE chat_settings ADD COLUMN character TEXT NOT NULL DEFAULT 'unset'`, no CHECK — matches sibling columns' TS-only validation style). `ChatSettings.character` (`settings.ts`) is a raw `string`, not the narrowed `Character` union, to avoid a settings.ts↔character.ts circular import — `setCharacter` is the only writer, so the column is always valid by construction; `getCharacter` still runtime-validates before returning rather than trusting an unchecked cast (`cavecrew-reviewer` flagged the original unchecked `as Character` cast as unsound-in-principle, fixed). Reviewer's other finding — that `ALTER TABLE ADD COLUMN ... NOT NULL DEFAULT` needs SQLite ≥ 3.32 to backfill existing rows — was checked empirically (`bun:sqlite` bundles 3.51.0, and a direct test confirmed correct backfill on a pre-populated table) and turned out to be a false positive; no fix needed.
