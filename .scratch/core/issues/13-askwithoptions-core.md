# T22 — askWithOptions (core, no Grammy)

Status: resolved

**Problem:** Closed choices are channel-agnostic; Telegram only renders buttons later. Caption length must be limited.

**Done when:** Core type/verb describes options + optional skip/reject; **caption max locked** (numeric constant in core); Reminder default labels **Красавчик** / **Оступился** available as defaults; validation rejects over-long captions. No Grammy keyboards here.

**Depends on:** none beyond package (can parallel early)

**Spec / arch links:** [CONTEXT.md](../../../CONTEXT.md) (askWithOptions), [spec/telegram-ux.md](../../../spec/telegram-ux.md), [spec/agent.md](../../../spec/agent.md), [architecture.md](../../../tech/architecture.md) (tool rule)

**Out of scope:** Inline keyboard; callback handling; parse_mode

**Tasks:**

- [x] **T22.1** Lock caption max length constant in `@sobri/core` (document number next to constant)
- [x] **T22.2** `askWithOptions` input/result types: options[], optional skip/reject, caption validation
- [x] **T22.3** Reminder default option labels constant: Красавчик / Оступился
- [x] **T22.4** Tests: over-long caption rejected; defaults exported

**Implementation note:** `packages/core/src/askwithoptions.ts`. Caption max locked at 64 **characters** — Telegram's `InlineKeyboardButton.text` limit (verified: distinct from `callback_data`'s 1–64 *bytes*, a different field/unit — easy to confuse). `createAskWithOptions` is the only validated constructor; `AskWithOptionsRequest`'s type alone doesn't enforce the check at runtime (TS types erase), documented explicitly on the type after `cavecrew-reviewer` flagged the bypass risk. Reviewed — 1 clarifying question (caption unit, verified via web search) + 1 medium finding (bypass-via-type-literal risk), both addressed.
