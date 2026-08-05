/**
 * Memory injection char budgets + shared token estimator (T64.1). See
 * .scratch/memory/issues/03-turn-injection-budget.md, spec/memory.md
 * (Injection), ADR 0003 / ADR 0007.
 *
 * Budgets are **characters**, not provider tokens. There is no tokenizer
 * in the repo on purpose: `MODEL_ID` is swappable, and a BPE package
 * would be wrong the moment the provider changes. One divisor converts
 * for docs and for T68's "nothing persisted exceeds what injection would
 * truncate" assertion — T64 and T68 must share this module.
 *
 * Starting numbers sit at the upper end of spec/memory.md's Phase-2
 * ranges. Final tuning is Phase 3 ([.scratch/memory/backlog.md]).
 */

/**
 * RU prose on o200k_base runs ~2.5–3.2 chars/token; 2.5 deliberately
 * under-estimates capacity (over-estimates tokens) so a budget is never
 * quietly exceeded.
 */
export const CHARS_PER_TOKEN = 2.5;

/** Deterministic, provider-independent token estimate. Shared with T68. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Speaker's Member Profile — ~300 tokens. Never truncated at read (T64.4). */
export const MEMBER_PROFILE_BUDGET_CHARS = 750;

/** Chat Profile — ~200 tokens. Never truncated at read (T64.4). */
export const CHAT_PROFILE_BUDGET_CHARS = 500;

/** Diary digest — ~600 tokens across the last few Days. Truncated at Day boundaries. */
export const DIGEST_BUDGET_CHARS = 1500;

/**
 * Soft per-other-member roster line. Spec starts at ~15 tokens for a
 * short known-gender line; unknown-gender copy is longer on purpose
 * («род неизвестен, без родовых окончаний»), so the soft cap sits
 * near ~40 tokens to avoid constant false alarms.
 */
export const ROSTER_PER_MEMBER_BUDGET_CHARS = 100;

/**
 * Max distinct Days considered for the digest window (spec: last 3–7).
 * Over-budget drops whole oldest Days inside this window.
 */
export const DIGEST_MAX_DAYS = 7;

/**
 * Session history injection — aligned with T73's ring char cap so the
 * injector never asks for more than the buffer already keeps.
 */
export const SESSION_HISTORY_BUDGET_CHARS = 8000;

/**
 * Per-Day Diary sum of note bodies (T68.2). A busy group closes ~10–20
 * Sessions/Day; starting guess leaves room for short notes, then
 * compaction rewrites oldest notes only. Phase 3 tunes this.
 */
export const DIARY_DAY_BUDGET_CHARS = 2000;

/**
 * Recall tool total result size (T65.2). Spec ≤900 tokens → chars via
 * the shared divisor. Phase 3 tunes ([.scratch/memory/backlog.md]).
 */
export const RECALL_RESULT_BUDGET_CHARS = 2250;

/** Recall max dated notes returned (T65.2) — ≈3–5 in spec. */
export const RECALL_MAX_RESULTS = 5;

/**
 * Half-window around a match in characters (~40 tokens × divisor).
 * Truncating from the head can drop the matched span.
 */
export const RECALL_WINDOW_RADIUS_CHARS = 100;
