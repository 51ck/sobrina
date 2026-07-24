/**
 * Session hub (T20). See .scratch/core/issues/11-session-hub.md,
 * spec/session.md, ADR 0004
 * (docs/adr/0004-agentic-session-vs-day.md).
 *
 * A Session is one in-flight conversation runtime **per chat** — RAM
 * only, distinct from Day (Day outlives many Sessions; a process
 * restart loses the Session but never durable ledger state). This hub
 * owns three things:
 *
 * - {@link SessionHub.getOrStart} — at most one Session per chat.
 * - {@link SessionHub.runTurn} — per-chat turn serialization (mutex):
 *   turns for the same chat queue behind each other; a failed turn
 *   never blocks the next queued turn from running.
 * - Idle timeout (T20.1 locked at {@link SESSION_IDLE_TIMEOUT_MS}, mid
 *   of spec's ~5–10 minute range): any `getOrStart` / `runTurn` call
 *   resets it; on fire the Session closes and the memory-refactor hook
 *   runs (no-op by default — Phase 1 has no Profile/Diary to refactor
 *   yet, per spec/memory.md).
 *
 * Ephemeral turn/message history itself is not stored here — this hub
 * only owns Session identity, the mutex, and the idle clock. The agent
 * board (T52 `runTurn` wiring) is what will actually accumulate and
 * then drop that history on idle close.
 */

/** T20.1 — idle timeout, locked mid-range of spec/session.md's ~5–10 minute quiet window. */
export const SESSION_IDLE_TIMEOUT_MS = 7 * 60 * 1000;

/** T20.5 — coalesce window for burst events (button/edit spam). Not applied to ordinary turns. */
export const SESSION_COALESCE_WINDOW_MS = 1500;

export type Session = {
  readonly chatId: string;
  readonly startedAt: number;
};

/** Invoked on idle close (T20.4). No-op by default in Phase 1 (no Profile/Diary yet). */
export type MemoryRefactorHook = (chatId: string) => void | Promise<void>;

export type SessionHubOptions = {
  readonly idleTimeoutMs?: number;
  readonly onIdleClose?: MemoryRefactorHook;
};

type SessionEntry = {
  session: Session;
  idleTimer: ReturnType<typeof setTimeout>;
  /** Tail of the per-chat turn chain — always settles, regardless of the turn's own outcome. */
  queue: Promise<void>;
};

export class SessionHub {
  private readonly entries = new Map<string, SessionEntry>();
  private readonly idleTimeoutMs: number;
  private readonly onIdleClose: MemoryRefactorHook;

  constructor(options: SessionHubOptions = {}) {
    this.idleTimeoutMs = options.idleTimeoutMs ?? SESSION_IDLE_TIMEOUT_MS;
    this.onIdleClose = options.onIdleClose ?? (() => {});
  }

  /**
   * At most one Session per chat (T20.2); create if none. Counts as
   * activity — resets the idle timer (T20.4) same as {@link runTurn}.
   */
  getOrStart(chatId: string): Session {
    const existing = this.entries.get(chatId);
    if (existing) {
      this.resetIdleTimer(chatId, existing);
      return existing.session;
    }
    const entry = this.createEntry(chatId);
    return entry.session;
  }

  /**
   * Run `fn` for `chatId` behind any in-flight turn for the same chat
   * (T20.3 mutex) — overlapping turns cannot interleave. A prior turn's
   * rejection never blocks this one from running. Counts as activity
   * (T20.4).
   */
  async runTurn<T>(chatId: string, fn: () => T | Promise<T>): Promise<T> {
    const entry = this.entries.get(chatId) ?? this.createEntry(chatId);
    this.resetIdleTimer(chatId, entry);

    const priorSettled = entry.queue;
    const result = priorSettled.then(fn);
    entry.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Number of currently open Sessions — test/introspection only. */
  get size(): number {
    return this.entries.size;
  }

  private createEntry(chatId: string): SessionEntry {
    const entry: SessionEntry = {
      session: { chatId, startedAt: Date.now() },
      idleTimer: this.scheduleIdleClose(chatId),
      queue: Promise.resolve(),
    };
    this.entries.set(chatId, entry);
    return entry;
  }

  private resetIdleTimer(chatId: string, entry: SessionEntry): void {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = this.scheduleIdleClose(chatId);
  }

  private scheduleIdleClose(chatId: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      // A rejecting onIdleClose hook must not crash the hub or surface
      // as an unhandled rejection — Phase 1's default hook is a no-op,
      // this only matters once a caller supplies a real one.
      this.closeIdle(chatId).catch(() => {});
    }, this.idleTimeoutMs);
  }

  /** Idle fired (T20.4): close Session, then run the memory-refactor hook. */
  private async closeIdle(chatId: string): Promise<void> {
    if (!this.entries.delete(chatId)) return;
    await this.onIdleClose(chatId);
  }
}

/**
 * T20.5 — optional trailing-call coalescer for burst events (e.g.
 * repeated button taps within `windowMs`): only the last call for a
 * given `key` inside the window actually runs `fn`, cancelling any
 * still-pending call for that key. Fire-and-forget; not wired into
 * {@link SessionHub.runTurn} or any ordinary turn path — nothing in
 * Phase 1 calls this yet, it exists for a future burst-event source
 * (telegram board) to opt into.
 */
export function createCoalescer(
  windowMs: number = SESSION_COALESCE_WINDOW_MS,
): (key: string, fn: () => void) => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return (key, fn) => {
    const existing = timers.get(key);
    if (existing) clearTimeout(existing);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        fn();
      }, windowMs),
    );
  };
}
