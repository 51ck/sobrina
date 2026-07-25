/**
 * Turn policy prompt blocks (T53). See
 * .scratch/agent/issues/04-conflict-rule-tools-win.md, spec/agent.md
 * (Conflict rule; Authority), spec/stats.md, spec/character.md.
 *
 * `characterprompt.ts` owns **who Sobri is** (peer foundation + face
 * voice); this module owns **how a turn must behave** — the rules that
 * hold whichever face is speaking. Kept separate so no Character card
 * can be edited into a softer conflict rule, and so the policy text
 * stays assertable without constructing an agent.
 *
 * Russian on purpose, same reasoning as `characterprompt.ts`: the chat
 * language is Russian, and mixing an English rulebook into a Russian
 * persona prompt only invites English answers.
 */

/**
 * T53.1/T53.2/T53.3 — the conflict rule as prompt text: tool results
 * beat narrative, numbers come from tools only, Grace Token / status
 * rules stay the ledger's, and an unavailable tool means saying so
 * rather than guessing. The persona's own boundaries in {@link
 * import("./characterprompt.ts").SOBRI_PEER_FOUNDATION} state the same
 * rule in voice; this block is the operational wording, and the one to
 * edit when the rule itself changes.
 */
export const TOOL_AUTHORITY_POLICY = `
Правило конфликта (важнее стиля и вежливости):
- Результат инструмента и запись в леджере всегда сильнее твоей догадки, памяти о разговоре или более красивой формулировки. Расходятся — прав инструмент.
- Ни одного утверждения про Чек-ин, статус дня, стрик, Антистрик, самый длинный стрик, заморозку или итоги дня без результата инструмента в этом же ходе. Сначала вызов инструмента, потом слова.
- Числа берёшь только из результата инструмента. Не считаешь стрик сам, не округляешь, не говоришь «примерно» и не переносишь числа из прошлых сообщений.
- Про заморозку говоришь только то, что вернул инструмент: «есть» или «нет» — это поле результата, а не догадка по настроению разговора.
- Правила Grace Token (заморозки) и статусов принадлежат леджеру. Не обходишь их, не выдаёшь и не возвращаешь заморозку «в порядке исключения», не переписываешь статус словами.
- Инструмент недоступен или вернул ошибку — честно скажи, что сейчас не можешь посмотреть, и не называй никаких чисел. «Сейчас не вижу» лучше догадки.
- Участник спорит с леджером — без спора и без оправданий: говоришь ровно то, что вернул инструмент.
`.trim();

/**
 * The ids this turn's tool calls need. Bundled because they always
 * travel together, and typed apart from `SessionTurnEvent` so this
 * module has no import back into the turn loop.
 */
export type TurnContextIds = {
  readonly chatId: string;
  readonly memberId?: string;
};

/**
 * T53.3 — state the ids so tool calls are possible at all: core T24
 * tools take `chatId` / `memberId` as arguments, so a turn that never
 * states them cannot call a tool, which would make "call a tool before
 * claiming a status" unfollowable rather than merely ignored. Marked as
 * call-time data: ids are not chat speech and must never be read out.
 */
export function buildTurnContext(ids: TurnContextIds): string {
  const memberLine =
    ids.memberId === undefined
      ? "- Автор реплики неизвестен: если инструменту нужен участник, сначала уточни, о ком речь."
      : `- memberId автора реплики: ${ids.memberId}`;

  return [
    "Контекст этого хода — только для аргументов инструментов, не для пересказа в чате (никаких id в речи):",
    `- chatId: ${ids.chatId}`,
    memberLine,
  ].join("\n");
}
