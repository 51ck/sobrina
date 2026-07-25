/**
 * Shared test fixtures for `@sobri/core` tests. Not a `.test.ts` file on
 * purpose — `bun test` only collects that suffix, so this module can
 * export helpers without becoming a suite of its own (same reasoning and
 * shape as `@sobri/telegram`'s `test-helpers.ts`).
 *
 * Holds the temp-store harness that had been copy-pasted between
 * `sessionturn.test.ts` and `turnpolicy.test.ts`, plus the turn-trace
 * fixture T53 needs (and T58/T60 reuse).
 */
import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestContext } from "@mastra/core/request-context";
import { computeDayKey, type DayKey } from "./day.ts";
import { migrate } from "./migrate.ts";
import {
  getOrCreateChat,
  updateSettings,
  type ChatSettings,
} from "./settings.ts";
import { openStore, type Store } from "./store.ts";

/** Temp-SQLite-per-test harness, auto-cleaned in `afterEach`. `prefix` just makes the tmp dir name traceable to its suite. */
export function useMigratedStore(prefix: string) {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), `sobri-${prefix}-`));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

/** Minimal execution context a core T24 tool's `execute` needs. */
export const toolCtx = { requestContext: new RequestContext() };

/**
 * A chat on a **same-calendar** rhythm (Reminder 20:00, Deadline 23:00),
 * plus today's Day key. Same-calendar on purpose: the ADR 0005 late-fix
 * fence is then tomorrow's Reminder, strictly after `now` whatever the
 * wall clock reads when the suite runs — an overnight rhythm would make
 * late-fix fixtures flake by time of day.
 */
export function seedSameCalendarChat(
  store: Store,
  chatId: string,
): { readonly settings: ChatSettings; readonly todayKey: DayKey } {
  getOrCreateChat(store, chatId);
  const settings = updateSettings(store, chatId, {
    reminderTime: "20:00",
    deadlineTime: "23:00",
  });
  return { settings, todayKey: computeDayKey(settings, new Date()) };
}

export type TurnTrace = {
  /** Tool ids that produced a **result** this turn — a throwing tool leaves no entry. */
  readonly toolCalls: readonly string[];
  readonly text: string;
};

/**
 * Wrap one tool so a *successful* `execute` appends its id to `calls`.
 * A Proxy (not a spread copy) so the tool keeps its class identity and
 * every other member Mastra put on it. Recording after the await is the
 * point: the trace means "tool results this turn had", so an
 * unavailable/throwing tool contributes nothing — which is exactly the
 * state the agent must not state numbers in (T53.3).
 */
function traceTool<T extends object>(tool: T, calls: string[]): T {
  return new Proxy(tool, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "execute" || typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const result = await (value as (...a: unknown[]) => unknown).apply(
          target,
          args,
        );
        calls.push((target as { id: string }).id);
        return result;
      };
    },
  });
}

/**
 * T53.3 — instrument a tool register list so the turn trace is
 * *observed* rather than written by the fake agent. Returns the same
 * tools (same types, callable identically) plus the live `toolCalls`
 * array they append to.
 */
export function traceToolCalls<T extends Record<string, object>>(
  tools: T,
): { readonly tools: T; readonly toolCalls: readonly string[] } {
  const toolCalls: string[] = [];
  const traced = Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => [
      name,
      traceTool(tool, toolCalls),
    ]),
  ) as T;
  return { tools: traced, toolCalls };
}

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

/**
 * T53.3 fixture — the conflict-rule violation spec/agent.md forbids:
 * the turn asserted a ledger fact while no ledger-reading tool returned
 * a result. Lightweight by design (the ticket asks for a fixture, not a
 * jailbreak-proof evaluator).
 */
export function claimsLedgerFactWithoutToolResult(
  trace: TurnTrace,
  ledgerToolIds: readonly string[],
): boolean {
  const readLedger = trace.toolCalls.some((id) => ledgerToolIds.includes(id));
  return statesLedgerFact(trace.text) && !readLedger;
}
