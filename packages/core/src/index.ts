/** @sobri/core — channel-agnostic domain (scaffold stub). */
export const CORE_PACKAGE = "@sobri/core" as const;

export {
  loadFoundationConfig,
  MissingFoundationEnvError,
  type FoundationConfig,
} from "./config.ts";

export {
  openStore,
  SQLITE_ACCESS,
  type Store,
} from "./store.ts";

export { migrate, MIGRATIONS, type Migration } from "./migrate.ts";

export {
  getOrCreateChat,
  getSettings,
  updateSettings,
  listAllChatSettings,
  ChatNotFoundError,
  InvalidSettingsError,
  DEFAULT_TIMEZONE,
  DEFAULT_GRACE_TOKEN_N,
  type ChatSettings,
  type ChatSettingsPatch,
  type ClockTime,
} from "./settings.ts";

export {
  joinChecklist,
  leaveChecklist,
  removeFromChecklist,
  listChecklist,
  isOnChecklist,
  type ChecklistMembership,
  type ChecklistMember,
} from "./checklist.ts";

export {
  computeDayKey,
  ensureOpenDay,
  getDay,
  closeDay,
  DayNotFoundError,
  type Day,
  type DayKey,
  type DayKeySettings,
  type DayStatus,
} from "./day.ts";

export {
  hasGraceToken,
  grantGraceToken,
  consumeGraceToken,
  resolveSlip,
  type SlipResolution,
  maybeEarnGraceToken,
  refundGraceToken,
} from "./grace.ts";

export {
  recordCheckIn,
  joinAndRecordCheckIn,
  getCheckIn,
  NotOnChecklistError,
  DayClosedError,
  type CheckIn,
  type CheckInIntent,
  type CheckInStatus,
} from "./checkin.ts";

export {
  listSilentChecklistMembers,
  autoSlipSilentMembers,
  closeDayAtDeadline,
  type CloseDayAtDeadlineResult,
} from "./deadline.ts";

export {
  isLateFixAllowed,
  nextReminderAfterDay,
  correctCheckIn,
  LateFixFenceUnknownError,
  LateFixNotAllowedError,
  CheckInNotFoundError,
  type LateFixSettings,
  type LateFixRejectReason,
  type CorrectCheckInResult,
} from "./latefix.ts";

export {
  computeStreak,
  computeAntistreak,
  computeLongestStreak,
  currentStreak,
  fullStats,
  type FullStats,
} from "./streak.ts";

export {
  resolveDay,
  type DayResolutionInput,
  type DayResolutionResult,
} from "./dayresolution.ts";

export {
  SessionHub,
  createCoalescer,
  sessionSourceId,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_COALESCE_WINDOW_MS,
  SESSION_TRANSCRIPT_MAX_ENTRIES,
  SESSION_TRANSCRIPT_MAX_CHARS,
  type Session,
  type SessionHubOptions,
  type SessionCloseMeta,
  type MemoryRefactorHook,
  type TranscriptEntry,
} from "./session.ts";

export {
  isReminderDue,
  isDeadlineDue,
  dueIntentsForChat,
  scanDueChats,
  tick,
  type WakeKind,
  type WakeIntent,
} from "./scheduler.ts";

export {
  createAskWithOptions,
  ASK_WITH_OPTIONS_CAPTION_MAX,
  REMINDER_DEFAULT_OPTIONS,
  REMINDER_SOBER_OPTION_ID,
  REMINDER_SLIP_OPTION_ID,
  CaptionTooLongError,
  type AskOption,
  type AskWithOptionsRequest,
  type AskWithOptionsResult,
} from "./askwithoptions.ts";

export {
  daySummaryFacts,
  formatDaySummaryFallback,
  type DaySummaryFacts,
} from "./daysummary.ts";

export {
  getCharacter,
  setCharacter,
  CHARACTER_CATALOG,
  UNSET_CHARACTER,
  InvalidCharacterError,
  type Character,
  type CharacterId,
} from "./character.ts";

export {
  createSobriTools,
  RECALL_DIARY_TOOL_DESCRIPTION,
  type SobriTools,
  type CreateSobriToolsOptions,
} from "./tools.ts";

export {
  recallDiary,
  normalizeRecallText,
  tokenizeRecallQuery,
  recallTokensMatch,
  windowAroundMatch,
  diaryBodyMatchesQuery,
  type RecallNote,
  type RecallDiaryResult,
  type RecallDiaryOptions,
} from "./memoryrecall.ts";

export {
  FORGET_MAX_DAYS,
  FORGET_MAX_NOTES,
  stripMatchingProse,
  stripMatchingNoteBody,
  looksLikeForgetArtifact,
  storeHasForgetArtifact,
  type ForgetApplyResult,
} from "./memoryforget.ts";

export {
  withChatMemoryLock,
  getMemberProfile,
  writeMemberProfile,
  getChatProfile,
  writeChatProfile,
  readDiaryDay,
  appendDiaryNote,
  replaceDiaryDay,
  listRecentDiaryDays,
  readDiaryRange,
  MemoryRevisionConflictError,
  type MemoryProfile,
  type DiaryNote,
  type DiaryDay,
  type MemoryWriteOptions,
} from "./memory.ts";

export {
  CHARS_PER_TOKEN,
  estimateTokens,
  MEMBER_PROFILE_BUDGET_CHARS,
  CHAT_PROFILE_BUDGET_CHARS,
  DIGEST_BUDGET_CHARS,
  DIARY_DAY_BUDGET_CHARS,
  ROSTER_PER_MEMBER_BUDGET_CHARS,
  DIGEST_MAX_DAYS,
  SESSION_HISTORY_BUDGET_CHARS,
  RECALL_RESULT_BUDGET_CHARS,
  RECALL_MAX_RESULTS,
  RECALL_WINDOW_RADIUS_CHARS,
} from "./memorybudget.ts";

export {
  counter,
  setCounterEmitForTests,
  type CounterEmit,
  type CounterFields,
  type CounterFieldValue,
} from "./counter.ts";

export {
  ANTI_AMNESIA_KEEP_RATIO,
  enforceProfileCap,
  enforceDiaryDayCap,
  isSlipEpisodeLine,
  extractPreservationAnchors,
  type ProfileCapResult,
  type DiaryCapResult,
} from "./memorycaps.ts";

export {
  listDigestCandidateDays,
  formatDiaryDayBlock,
  buildDiaryDigest,
  buildRosterBlock,
  buildSessionHistoryBlock,
  buildTurnMemoryInjection,
  type TurnMemoryInjectionInput,
} from "./turninjection.ts";

export { statesLedgerFact } from "./ledgerfact.ts";

export {
  hasLabelProse,
  statesSettingsFact,
  writerPayloadViolatesPolicy,
  hasFirstPersonSobri,
  writerPayloadHasFirstPersonSobri,
} from "./memorypolicy.ts";

export { MEMORY_WRITER_SYSTEM_PROMPT } from "./memorywriterprompt.ts";

export {
  MEMORY_WRITER_MAX_PASSES_PER_DAY,
  MEMORY_WRITER_SCHEMA_REPAIR_ATTEMPTS,
  MEMORY_WRITER_TEMPERATURE,
  memoryWriterEditsSchema,
  parseMemoryWriterEdits,
  rejectWriterEditsIfUnsafe,
  isEmptyWriterEdits,
  collectWriterPayloadTexts,
  transcriptHasMemberSpeech,
  pickSpeakerMemberId,
  buildWriterUserPrompt,
  buildMemoryWriterInput,
  applyMemoryWriterEdits,
  runMemoryWriterPass,
  scheduleMemoryWriterPass,
  createMemoryWriterIdleClose,
  createProductionMemoryWriterFactory,
  awaitPendingMemoryWriters,
  pendingMemoryWriterCount,
  resetMemoryWriterStateForTests,
  type MemoryWriterEdits,
  type MemoryWriter,
  type CreateMemoryWriter,
  type MemoryWriterPassDeps,
  type MemoryWriterCloseContext,
  type MemoryWriterInput,
} from "./memorywriter.ts";

export {
  getMemberIdentity,
  touchMemberTelegramIdentity,
  setMemberAddressForm,
  setMemberGender,
  listChatRoster,
  formatRosterLine,
  type MemberGender,
  type MemberIdentity,
  type RosterEntry,
  type TelegramIdentityTouch,
} from "./memberidentity.ts";

export {
  resolveCheckInDay,
  type ChatDayResolution,
  type DayWriteAccess,
} from "./checkinday.ts";

export {
  createSobriAgent,
  loadAgentModelId,
  MissingModelEnvError,
  type CreateSobriAgentOptions,
} from "./agent.ts";

export {
  SOBRI_PEER_FOUNDATION,
  buildBaseInstructions,
  buildInstructions,
  buildInstructionsForChat,
  FACE_CARDS,
  type FaceCard,
} from "./characterprompt.ts";

export {
  TOOL_AUTHORITY_POLICY,
  MEMBER_GENDER_POLICY,
  DAY_RESOLUTION_POLICY,
  CHECK_IN_POLICY,
  REMINDER_VOICE_POLICY,
  DAY_SUMMARY_POLICY,
  RECALL_POLICY,
  VOICING_POLICY,
  buildTurnPolicy,
  buildTurnContext,
  type TurnContextIds,
} from "./turnpolicy.ts";

export {
  runTurn,
  runTurnHeld,
  createMessageTurnRunner,
  createProductionAgentFactory,
  buildTurnInstructions,
  cachedPromptTokensFromUsage,
  reminderDefaultOptions,
  reminderFallbackTurn,
  createReminderTurnRunner,
  buildReminderTurnInput,
  createSummaryTurnRunner,
  buildSummaryTurnInput,
  daySummaryFallbackTurn,
  REMINDER_FALLBACK_TEXT,
  type ReminderWake,
  type ReminderTurnRunnerDeps,
  type MessageTurnEvent,
  type MessageTurnRunnerDeps,
  type SessionTurnKind,
  type SessionTurnEvent,
  type TurnResult,
  type SessionTurnAgent,
  type RunTurnDeps,
  type ProductionAgentFactoryDeps,
} from "./sessionturn.ts";
