/**
 * Memory caps enforcement (T68). See
 * .scratch/memory/issues/07-caps-enforcement.md, ADR 0008,
 * spec/memory.md (Injection / Forgetting).
 *
 * Make room, never reject the newest. Caps use the same char budgets and
 * {@link import("./memorybudget.ts").estimateTokens} as T64 injection —
 * one estimator, no second implementation.
 */
import {
  CHAT_PROFILE_BUDGET_CHARS,
  DIARY_DAY_BUDGET_CHARS,
  MEMBER_PROFILE_BUDGET_CHARS,
} from "./memorybudget.ts";

/** Compress may not drop below this fraction of the previous body (T68.4). */
export const ANTI_AMNESIA_KEEP_RATIO = 0.5;

export type ProfileCapOptions = {
  /** Display names / address forms that must not vanish from Chat Profile. */
  readonly checklistLabels?: readonly string[];
};

export type ProfileCapResult = {
  readonly body: string;
  /** Body still exceeds budget after best-effort compress — persist anyway. */
  readonly overCapPersisted: boolean;
  /** Compress would erase too much — rejected; full proposed body kept. */
  readonly antiAmnesiaRejected: boolean;
};

export type DiaryNoteInput = {
  readonly body: string;
  readonly source?: string | null;
};

export type DiaryNoteOut = {
  readonly body: string;
  readonly source: string;
};

export type DiaryCapResult = {
  readonly notes: readonly DiaryNoteOut[];
  readonly compacted: boolean;
  readonly preservationFailed: boolean;
  readonly overCapPersisted: boolean;
};

/** Slip-episode narrative — drop first under compaction (T68.3). */
const SLIP_LINE_RE =
  /срыв|сорвал|сорвала|сорвался|сорвалась|выпил|выпила|напил|напилась|рецидив/i;

/** Open promises / Sobri follow-ups. */
const PROMISE_RE = /открыто\s*:|спросить|пообеща/i;

/** Audience / topic / fuss boundaries. */
const BOUNDARY_RE = /не\s+обсуждать|не\s+спрашивай|не\s+надо\s+праздн|границ/i;

/** Dated commitments — digits + month-ish or weekday cues. */
const DATE_RE =
  /\d{1,2}[./-]\d{1,2}|\d{4}-\d{2}-\d{2}|\d{1,2}-го|в\s+(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)|суд\s+\d/i;

export function isSlipEpisodeLine(line: string): boolean {
  return SLIP_LINE_RE.test(line);
}

function splitLines(body: string): string[] {
  return body.split(/\n/).filter((line) => line.trim() !== "");
}

function joinLines(lines: readonly string[]): string {
  return lines.join("\n");
}

/** True when `line` restates or extends a line already in `previous`. */
function lineKnownFromPrevious(line: string, previous: string | null): boolean {
  if (previous === null || previous === "") return false;
  const trimmed = line.trim();
  for (const prevLine of splitLines(previous)) {
    const p = prevLine.trim();
    if (p.length === 0) continue;
    if (trimmed === p || trimmed.includes(p) || p.includes(trimmed)) {
      return true;
    }
  }
  return false;
}

function dropSlipLines(text: string): string {
  return joinLines(splitLines(text).filter((line) => !isSlipEpisodeLine(line)));
}

/**
 * Extract preservation anchors from prose (T68.3). Slip-only lines
 * contribute nothing — they are what compaction is allowed to drop.
 */
export function extractPreservationAnchors(text: string): string[] {
  const anchors: string[] = [];
  for (const line of splitLines(text)) {
    if (isSlipEpisodeLine(line) && !DATE_RE.test(line) && !PROMISE_RE.test(line) && !BOUNDARY_RE.test(line)) {
      continue;
    }
    if (DATE_RE.test(line) || PROMISE_RE.test(line) || BOUNDARY_RE.test(line)) {
      anchors.push(line.trim());
    }
    // Short address-form cues («звать X», «на ты»).
    if (/(звать|обращ|на ты|на вы)/i.test(line)) {
      anchors.push(line.trim());
    }
  }
  return anchors;
}

function preservationHolds(
  original: string,
  candidate: string,
): boolean {
  const anchors = extractPreservationAnchors(original);
  for (const anchor of anchors) {
    // Require a stable substring — full line when short, else a date/promise token.
    if (anchor.length <= 80) {
      if (!candidate.includes(anchor)) return false;
    } else if (DATE_RE.test(anchor)) {
      const m = anchor.match(DATE_RE);
      if (m && !candidate.includes(m[0]!)) return false;
    } else if (PROMISE_RE.test(anchor)) {
      if (!PROMISE_RE.test(candidate)) return false;
    } else if (BOUNDARY_RE.test(anchor)) {
      if (!BOUNDARY_RE.test(candidate)) return false;
    }
  }
  return true;
}

function checklistMaterialRemoved(
  previous: string,
  candidate: string,
  labels: readonly string[],
): boolean {
  for (const label of labels) {
    const trimmed = label.trim();
    if (!trimmed) continue;
    if (previous.includes(trimmed) && !candidate.includes(trimmed)) {
      return true;
    }
  }
  return false;
}

/**
 * T68.1 / T68.4 — Profile write gate. Drops least-reinforced (old, not
 * restated) material; slip-episode lines among those go first. Newest
 * lines (absent from `previous`) are never dropped. Still over → persist
 * and flag. Anti-amnesia rejects a compress that halves the prior body or
 * erases Checklist labels.
 */
export function enforceProfileCap(
  proposed: string,
  previous: string | null,
  budgetChars: number,
  opts: ProfileCapOptions = {},
): ProfileCapResult {
  if (proposed.length <= budgetChars) {
    return {
      body: proposed,
      overCapPersisted: false,
      antiAmnesiaRejected: false,
    };
  }

  const labels = opts.checklistLabels ?? [];
  // Writer already erased a Checklist member — reject the write, keep prior.
  if (
    previous !== null &&
    labels.length > 0 &&
    checklistMaterialRemoved(previous, proposed, labels)
  ) {
    return {
      body: previous,
      overCapPersisted: previous.length > budgetChars,
      antiAmnesiaRejected: true,
    };
  }

  const lines = splitLines(proposed);
  const newest: string[] = [];
  const reinforced: string[] = [];
  const droppable: string[] = [];

  for (const line of lines) {
    if (!lineKnownFromPrevious(line, previous)) {
      newest.push(line);
    } else if (isSlipEpisodeLine(line)) {
      droppable.push(line);
    } else {
      reinforced.push(line);
    }
  }

  // Least-reinforced first: slip-tagged old lines, then other old lines
  // from the top (earliest in document).
  const dropOrder = [...droppable, ...reinforced];
  let keptOld = [...dropOrder];
  let body = joinLines([...keptOld, ...newest]);

  while (body.length > budgetChars && keptOld.length > 0) {
    keptOld = keptOld.slice(1);
    body = joinLines([...keptOld, ...newest]);
  }

  const prevLen = previous?.length ?? 0;
  if (prevLen > 0 && body.length < prevLen * ANTI_AMNESIA_KEEP_RATIO) {
    return {
      body: proposed,
      overCapPersisted: true,
      antiAmnesiaRejected: true,
    };
  }

  if (
    previous !== null &&
    labels.length > 0 &&
    checklistMaterialRemoved(previous, body, labels)
  ) {
    // Compress would erase Checklist material — reject compress only;
    // keep proposed (newest edit non-negotiable), persist loud if over.
    return {
      body: proposed,
      overCapPersisted: proposed.length > budgetChars,
      antiAmnesiaRejected: true,
    };
  }

  return {
    body,
    overCapPersisted: body.length > budgetChars,
    antiAmnesiaRejected: false,
  };
}

function dayCharSum(notes: readonly DiaryNoteInput[]): number {
  return notes.reduce((sum, n) => sum + n.body.length, 0);
}

/**
 * Merge older notes into one compaction note: drop slip lines, keep
 * preservation anchors, truncate only if still needed.
 */
function compactOlderBodies(bodies: readonly string[], maxChars: number): string {
  const combined = bodies.join("\n");
  let text = dropSlipLines(combined);
  if (text.length === 0) {
    // Everything was slip — keep a tiny stub so we don't invent content.
    text = combined.slice(0, Math.min(40, maxChars));
  }
  if (text.length <= maxChars) return text;

  // Keep preservation anchors, then fill with remaining non-slip lines.
  const anchors = extractPreservationAnchors(text);
  const anchorText = joinLines(anchors);
  if (anchorText.length > 0 && anchorText.length <= maxChars) {
    const rest = splitLines(text).filter((line) => !anchors.includes(line.trim()));
    let out = anchorText;
    for (const line of rest) {
      const next = out.length === 0 ? line : `${out}\n${line}`;
      if (next.length > maxChars) break;
      out = next;
    }
    return out;
  }

  // Last resort: truncate but keep start (dates often lead).
  return text.slice(0, maxChars);
}

/**
 * T68.2 / T68.3 — per-Day Diary cap. Newest note is never rewritten.
 * Older notes compact into fewer notes with `source: 'compaction'`.
 * Preservation failure → leave Day unchanged and flag.
 */
export function enforceDiaryDayCap(
  notes: readonly DiaryNoteInput[],
  budgetChars: number = DIARY_DAY_BUDGET_CHARS,
): DiaryCapResult {
  const normalized = notes.map((n) => ({
    body: n.body,
    source: n.source ?? "compaction",
  }));

  if (normalized.length === 0 || dayCharSum(normalized) <= budgetChars) {
    return {
      notes: normalized,
      compacted: false,
      preservationFailed: false,
      overCapPersisted: false,
    };
  }

  // Single note over cap: newest is non-negotiable — persist loud.
  if (normalized.length === 1) {
    return {
      notes: normalized,
      compacted: false,
      preservationFailed: false,
      overCapPersisted: true,
    };
  }

  const newest = normalized[normalized.length - 1]!;
  const older = normalized.slice(0, -1);
  const roomForOlder = Math.max(0, budgetChars - newest.body.length);
  const originalOlderText = older.map((n) => n.body).join("\n");
  const compactedBody = compactOlderBodies(
    older.map((n) => n.body),
    roomForOlder,
  );

  const candidate =
    compactedBody.trim() === ""
      ? [newest]
      : [{ body: compactedBody, source: "compaction" as const }, newest];

  const candidateText = candidate.map((n) => n.body).join("\n");
  if (!preservationHolds(originalOlderText, candidateText)) {
    return {
      notes: normalized,
      compacted: false,
      preservationFailed: true,
      overCapPersisted: dayCharSum(normalized) > budgetChars,
    };
  }

  return {
    notes: candidate,
    compacted: true,
    preservationFailed: false,
    overCapPersisted: dayCharSum(candidate) > budgetChars,
  };
}

export {
  MEMBER_PROFILE_BUDGET_CHARS,
  CHAT_PROFILE_BUDGET_CHARS,
  DIARY_DAY_BUDGET_CHARS,
};
