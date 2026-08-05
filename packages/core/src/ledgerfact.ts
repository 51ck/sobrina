/**
 * Ledger-fact heuristic shared by the outbound conflict-rule fixture
 * (T53) and the memory writer payload gate (T67.5). One implementation
 * so the two paths cannot drift.
 */

const LEDGER_KEYWORDS = ["стрик", "заморозк", "трезв", "оступ", "чек-ин"];
const GRACE_TOKEN_STATE = /заморозк\S*\s+(есть|нет)/i;

/**
 * True when `text` asserts a ledger-owned fact: a number alongside a
 * ledger word, or a bare "заморозка есть/нет". Deliberately narrower
 * than "contains a digit" — a reply may say «в 21:00» or «1 января»
 * without claiming anything the ledger owns.
 */
export function statesLedgerFact(text: string): boolean {
  const lower = text.toLowerCase();
  const mentionsLedger = LEDGER_KEYWORDS.some((word) => lower.includes(word));
  return (mentionsLedger && /\d/.test(text)) || GRACE_TOKEN_STATE.test(lower);
}
