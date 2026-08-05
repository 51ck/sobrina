/**
 * Structured JSON-line counters (T77). Generalises the existing
 * `console.log(JSON.stringify({ event, ... }))` pattern in inbound /
 * session / memorywriter — no metrics backend, no new infra.
 *
 * Fields are metrics only: sizes, rates, outcomes, latencies. Never
 * Profile / Diary / transcript prose.
 */
export type CounterFieldValue = string | number | boolean | null;

export type CounterFields = Readonly<
  Record<string, CounterFieldValue | undefined>
>;

export type CounterEmit = (line: Record<string, unknown>) => void;

function defaultEmit(line: Record<string, unknown>): void {
  console.log(JSON.stringify(line));
}

let emit: CounterEmit = defaultEmit;

/** Test seam — pass `null` to restore the default console sink. */
export function setCounterEmitForTests(next: CounterEmit | null): void {
  emit = next ?? defaultEmit;
}

/**
 * Emit one structured counter line.
 *
 * Shape: `{ counter: name, ...fields }` — same JSON-line transport as
 * `event:` logs, greppable by the `counter` key.
 */
export function counter(name: string, fields: CounterFields = {}): void {
  const line: Record<string, unknown> = { counter: name };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) line[key] = value;
  }
  emit(line);
}
