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
 * Ephemeral turn/message history **is** stored here as of T73 (see
 * .scratch/phase1-gaps/issues/02-session-transcript-buffer.md): each
 * Session carries a RAM-only transcript ring
 * ({@link SessionHub.appendTranscript} / {@link SessionHub.readTranscript}),
 * bounded by both {@link SESSION_TRANSCRIPT_MAX_ENTRIES} and
 * {@link SESSION_TRANSCRIPT_MAX_CHARS}. It dies with the Session — on
 * idle close a snapshot is handed to {@link MemoryRefactorHook} and the
 * ring is dropped; a process restart loses it outright, as
 * spec/session.md requires.
 */

/** T20.1 — idle timeout, locked mid-range of spec/session.md's ~5–10 minute quiet window. */
export const SESSION_IDLE_TIMEOUT_MS = 7 * 60 * 1000;

/** T20.5 — coalesce window for burst events (button/edit spam). Not applied to ordinary turns. */
export const SESSION_COALESCE_WINDOW_MS = 1500;

/**
 * T73 — max turn records kept per Session. Tunable: raise for longer
 * recall, lower to shrink the prompt budget T64 injects this under.
 */
export const SESSION_TRANSCRIPT_MAX_ENTRIES = 40;

/**
 * T73 — max total characters across the ring, evaluated alongside
 * {@link SESSION_TRANSCRIPT_MAX_ENTRIES} so a few long messages cannot
 * blow the prompt budget. The newest record is never evicted by this
 * cap: one overlong message must not empty the whole window. Tunable.
 */
export const SESSION_TRANSCRIPT_MAX_CHARS = 8000;

export type Session = {
  readonly chatId: string;
  readonly startedAt: number;
};

/**
 * T73 — one line of the Session's ephemeral transcript. `kind` is
 * deliberately absent — `SessionTurnKind` (sessionturn.ts) describes why
 * a turn ran, not what was said, and importing it here would make a
 * module cycle. Durable names live on the Member Profile identity strip
 * (T74); the ring stays author-tagged by `memberId` only.
 */
export type TranscriptEntry = {
  /** Absent = Sobri's own line, or a member the channel could not name. */
  readonly memberId?: string;
  readonly role: "member" | "sobri";
  readonly text: string;
  readonly at: number;
};

/**
 * Invoked on idle close (T20.4). No-op by default in Phase 1 (no
 * Profile/Diary yet).
 *
 * `transcript` is a **snapshot** (T73) taken before the Session entry is
 * deleted — by the time the hook runs the Session is already gone and
 * its ring is unreachable, so the hook holds the only remaining copy.
 * This is what Phase 2's memory writer consumes to summarise the recent
 * exchange. Oldest-first.
 */
export type MemoryRefactorHook = (
  chatId: string,
  transcript: readonly TranscriptEntry[],
) => void | Promise<void>;

export type SessionHubOptions = {
  readonly idleTimeoutMs?: number;
  readonly onIdleClose?: MemoryRefactorHook;
};

type SessionEntry = {
  session: Session;
  idleTimer: ReturnType<typeof setTimeout>;
  /** Tail of the per-chat turn chain — always settles, regardless of the turn's own outcome. */
  queue: Promise<void>;
  /** T73 — RAM-only transcript ring, oldest-first. Dies with the Session. */
  transcript: TranscriptEntry[];
  /** Running `text.length` total of {@link SessionEntry.transcript}. */
  transcriptChars: number;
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

  /**
   * T73 — append one line to the chat's live Session transcript. Does
   * **not** count as activity: the idle timer is left alone, so writing
   * a record can never extend a Session's life (`getOrStart` / `runTurn`
   * own that). Starts nothing — with no open Session the record has
   * nowhere to go and is dropped, which is not an error.
   */
  appendTranscript(chatId: string, entry: TranscriptEntry): void {
    const open = this.entries.get(chatId);
    if (!open) return;

    open.transcript.push(entry);
    open.transcriptChars += entry.text.length;

    while (
      open.transcript.length > SESSION_TRANSCRIPT_MAX_ENTRIES ||
      (open.transcript.length > 1 &&
        open.transcriptChars > SESSION_TRANSCRIPT_MAX_CHARS)
    ) {
      const evicted = open.transcript.shift();
      if (!evicted) break;
      open.transcriptChars -= evicted.text.length;
    }
  }

  /**
   * T73 — the current transcript window, oldest-first. Empty when the
   * chat has no open Session.
   */
  readTranscript(chatId: string): readonly TranscriptEntry[] {
    return this.entries.get(chatId)?.transcript.slice() ?? [];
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
      transcript: [],
      transcriptChars: 0,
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
    const entry = this.entries.get(chatId);
    if (!entry) return;
    // T73 — snapshot before the delete. The delete stays *ahead* of the
    // await on purpose (T20.4): a message arriving mid-close must start
    // a fresh Session rather than queue behind the closing one.
    const transcript = entry.transcript.slice();
    this.entries.delete(chatId);
    await this.onIdleClose(chatId, transcript);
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
