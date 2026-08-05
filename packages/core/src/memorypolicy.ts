/**
 * Save policy payload checks (T67). See
 * .scratch/memory/issues/05-save-policy.md, spec/memory.md
 * (What Sobri remembers), spec/agent.md (conflict rule).
 *
 * Prompt wording carries the keep/never lists; this module is the
 * load-bearing gate on the writer's structured edit payload — ledger
 * state and `ключ: значение` label prose never reach the store.
 */
import { statesLedgerFact } from "./ledgerfact.ts";

/**
 * Case-file `ключ: значение` line. Allows the archivist's own
 * «открыто: …» promise marker from the writer prompt / ADR voice rules.
 */
const LABEL_PROSE_LINE =
  /(?:^|\n)\s*(?!открыто:)[\p{L}][\p{L}\p{N} _-]{0,39}:\s+\S/u;

/** Settings-owned clock/face assertions — not casual mention of a Reminder. */
const SETTINGS_VALUE =
  /(?:настройк\S*\s*[:-]\s*\S+|дедлайн\s+\d{1,2}:\d{2}|время\s+напоминания\s*[:-]\s*\S+|персонаж\s*[:-]\s*\S+)/i;

/**
 * True when `text` is `ключ: значение` label prose the reply persona
 * would echo back into the chat (T67.5).
 */
export function hasLabelProse(text: string): boolean {
  return LABEL_PROSE_LINE.test(text);
}

/**
 * True when `text` asserts a settings-owned value (times, Character face,
 * etc.) that belongs in the ledger/settings tools, not memory prose.
 */
export function statesSettingsFact(text: string): boolean {
  return SETTINGS_VALUE.test(text);
}

/**
 * True when any field of a writer edit payload violates the never-in-
 * memory-prose rule: ledger facts, settings values, or label prose.
 * Whole-payload rejection — callers never apply field-by-field (T66/T67).
 */
export function writerPayloadViolatesPolicy(texts: readonly string[]): boolean {
  for (const text of texts) {
    const trimmed = text.trim();
    if (!trimmed) continue;
    if (statesLedgerFact(trimmed)) return true;
    if (statesSettingsFact(trimmed)) return true;
    if (hasLabelProse(trimmed)) return true;
  }
  return false;
}

/**
 * First-person Sobri self-reference in writer output — faces of both
 * genders would voice the wrong ending if this lands in the Diary
 * (T66.1 / T66.10). Member-quoted «я» inside longer prose is tolerated;
 * these patterns are the archivist speaking as Sobri.
 */
// `\b` is ASCII-word only — use a Unicode letter boundary for «я».
// Covers common archivist slips; member-quoted «я …» in longer prose can
// still false-positive — prefer third-person rewrite in the prompt.
const FIRST_PERSON_SOBRI =
  /(?:^|[^\p{L}])я\s+(?:обещал\S*|отвеч\S*|узна\S*|спрошу|спросил\S*|сохран\S*|записал\S*|напомнил\S*|открыт\S*|сдела\S*|буд\S*)/iu;

export function hasFirstPersonSobri(text: string): boolean {
  return FIRST_PERSON_SOBRI.test(text);
}

export function writerPayloadHasFirstPersonSobri(
  texts: readonly string[],
): boolean {
  return texts.some((t) => hasFirstPersonSobri(t));
}

export { statesLedgerFact };
