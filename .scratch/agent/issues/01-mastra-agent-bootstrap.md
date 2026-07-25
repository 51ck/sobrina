# T50 — Mastra agent bootstrap

Status: resolved

**Problem:** Agent runtime must live in `@sobri/core` with model env, not in the Grammy package.

**Done when:** Mastra agent (or equivalent Mastra agent construct) constructed in core; reads `MODEL_ID` + provider key(s) from env; fails clearly if required model env missing when generate is invoked; no Telegram imports in agent module.

**Depends on:** foundation T4 (env names) ([../foundation/issues/04-env-naming-and-config-load.md](../../foundation/issues/04-env-naming-and-config-load.md)); core package from foundation T1

**Spec / arch links:** [architecture.md](../../../tech/architecture.md) (Mastra placement; Models), [spec/agent.md](../../../spec/agent.md)

**Out of scope:** Grammy; character prose (T51); tool list completeness (core T24 + T52)

**Tasks:**

- [x] **T50.1** Add Mastra dependency to `@sobri/core`; agent module path documented
- [x] **T50.2** Wire `MODEL_ID` + provider API key env into model router
- [x] **T50.3** `createSobriAgent(...)` (name may vary) factory with empty/minimal instructions stub
- [x] **T50.4** Fail-fast or clear error when model env missing on first generate
- [x] **T50.5** Assert agent package graph: no `@sobri/telegram` / grammy import from agent module

**Implementation note:** `packages/core/src/agent.ts` (`createSobriAgent`, `loadAgentModelId`, `MissingModelEnvError`). `@mastra/core` was already a core dependency (scaffolded earlier); no new package needed. **Key finding**: Mastra 1.52 ships a built-in provider registry that resolves a magic-string `MODEL_ID` (e.g. `"openai/gpt-4o-mini"`) to a provider and reads *that provider's own* API key env var itself (`OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, ...) — this module never hardcodes a provider SDK or a specific key name, matching architecture.md's "OPENAI_API_KEY / DEEPSEEK_API_KEY (as used)" line exactly. `loadAgentModelId` only validates `MODEL_ID` itself is set (core's own env contract, same pattern as `loadFoundationConfig`/`loadTelegramConfig`); the provider-key-specific failure is Mastra's own error at actual `generate()` time, not duplicated here. T50.5 is a real test (`agent.test.ts`), not just a doc claim: it reads `agent.ts`'s source and asserts no import line references `@sobri/telegram` or `grammy`.
