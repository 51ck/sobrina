# T74 — Member identity: name, address form, grammatical gender

Status: resolved

**Problem:** There is no member name anywhere in the system. `memberId` is `tg:user:<id>` (`packages/telegram/src/identity.ts:26`), `wireInboundHandlers` reads `ctx.from?.id` and discards `first_name` / `username` (`packages/telegram/src/inbound.ts:96,110`), and no migration has a name column. The owner's first-named goal is "remember names" and nothing on the board could store one.

Grammatical gender is the sharper half. Russian inflects the past tense — «отметился» / «отметилась», «трезвый» / «трезвая» — so without it every turn is a coin flip, and one wrong ending breaks the continuous-person illusion faster than forgetting anything does. Telegram cannot supply it; only the person can.

**Done when:** The inbound path captures the display name Telegram already sends on every update and keeps it fresh when it changes. A member's address form («зови Серёга, не Сергей») and grammatical gender are recorded when the person states them, and live in the Member Profile like every other person fact ([ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md)) — no separate CRM table. Gender defaults to **unknown**, and unknown means the prompt instructs gender-neutral constructions rather than a guess; a guessed ending is worse than an awkward one. Because the Member Profile crosses chats, a name and gender learned in one group are known in the next. A roster read verb returns `{name, addressForm, gender}` for a chat's Checklist members, cheap enough to call every turn — T64 injects it.

**Depends on:** T63; telegram T31 (identity bridge), core T12 (Checklist membership)

**Spec / arch links:** [spec/memory.md](../../../spec/memory.md) (What Sobri remembers, Injection), [ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md), [CONTEXT.md](../../../CONTEXT.md) (Member Profile)

**Out of scope:** Per-member profile tables beyond what T63 already added; inferring gender from a name or from Telegram metadata; asking members their gender unprompted; pronoun UI in `/settings`

**Tasks:**

- [x] **T74.1** Capture `first_name` / `username` at inbound; refresh on change; never overwrite a self-stated address form with the Telegram name
- [x] **T74.2** Address form and gender as Member Profile material the writer maintains when the person states one
- [x] **T74.3** Unknown gender → gender-neutral construction rule in the prompt, not a default guess
- [x] **T74.4** Roster read verb for a chat's Checklist members
- [x] **T74.5** `identity.ts`'s "no cross-chat leakage" doc comment corrected — namespacing still holds, the leakage claim does not ([ADR 0009](../../../docs/adr/0009-member-profile-crosses-chats.md))
- [x] **T74.6** Tests: a name arrives from a plain message; «меня вообще-то Серёга зовут» updates the address form; «я она» updates gender; unknown gender yields no gendered ending in a generated line; a name learned in chat A is present in chat B

## Implementation notes

- Migration `009`: `display_name`, `username`, `address_form`, `gender` (default `unknown`) on `member_profiles` — identity strip, not a new CRM table.
- Core verbs in `packages/core/src/memberidentity.ts`: `touchMemberTelegramIdentity`, `setMemberAddressForm`, `setMemberGender`, `listChatRoster`, `formatRosterLine`.
- Telegram inbound calls `touchMemberTelegramIdentity` on every group update with `first_name` / `username`.
- `MEMBER_GENDER_POLICY` in `turnpolicy.ts` on every turn kind.
- Writer (T66) will call the set-* verbs when speech states a form/gender; T64 injects `listChatRoster`.
