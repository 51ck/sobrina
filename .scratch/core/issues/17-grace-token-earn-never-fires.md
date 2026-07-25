# T26 — Grace Token never earned through `recordCheckIn`

Status: needs-triage

**Problem:** `recordCheckIn` calls `maybeEarnGraceToken(store, chat, member, 0, settings.graceTokenN)` with a hardcoded `0` as `currentStreak` (`packages/core/src/checkin.ts`). `maybeEarnGraceToken` returns early on `currentStreak < graceTokenN`, so with any `graceTokenN >= 1` (default **3**) a Grace Token is **never** granted by the Check-in path. Members never get заморозка, so a slip always resolves to `major_slip`.

The `0` was correct when T15 landed (T18.1's Streak walk did not exist yet — `maybeEarnGraceToken`'s doc says callers pass "their own interim sober-run count until then"), but `computeStreak` / `fullStats` (T18) have shipped since and the call site was never updated.

**Found by:** agent T53's turn-trace fixture — three consecutive sober Check-ins through the T24 `recordCheckIn` tool leave `fullStats.hasGraceToken === false` with `graceTokenN` at its default 3.

**Done when:** `recordCheckIn`'s earn call passes the member's actual sober Streak (T18.1 `computeStreak` over their history, read after the write lands); a sober Check-in that brings the Streak to `graceTokenN` grants exactly one token; cap 1 and re-earn-after-spend behavior stay as ADR 0001 / spec/stats.md describe; test covers N sober Days in a row → `hasGraceToken` true.

**Spec / arch links:** [spec/stats.md](../../../spec/stats.md) (Grace Token — Earn), [ADR 0001](../../../docs/adr/0001-grace-token.md), [core T15](06-grace-token-rules.md), [core T18](09-streak-and-full-stats.md)

**Out of scope:** Changing the earn rule itself; Antistreak; late-fix refund (T17, separate path and already token-aware)
