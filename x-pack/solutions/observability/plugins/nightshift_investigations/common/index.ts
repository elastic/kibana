/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Severity } from '@kbn/significant-events-schema';
import type { InvestigationTriggerType } from './workflows/triggers';

export type { Severity } from '@kbn/significant-events-schema';

export type { AlertSourceMode } from './automation_limits';

export {
  MAX_RULE_NAMES,
  MAX_ALERT_SOURCES,
  MAX_ALERT_SOURCE_LENGTH,
  CLASSIC_ALERT_SOURCE,
  UNIVERSAL_ALERT_SOURCE,
  EXTERNAL_ALERT_SOURCE,
  MAX_AUTOMATION_INSTRUCTIONS_LENGTH,
} from './automation_limits';
export {
  DATA_SCAN_CONNECTOR_ID,
  DATA_SCAN_CONNECTOR_NAME,
  DATA_SCAN_SOURCE,
  EMPTY_SCAN_COUNTS,
  MAX_SCAN_HISTORY,
  SCAN_FEED_MAX_NODES_PER_SCAN,
  SCAN_FEED_NODE_KINDS,
  SCAN_FEED_PAGE_SIZE,
  SCAN_HEARTBEAT_MS,
  SCAN_SOURCES,
  SCAN_SOURCE_BY_CONNECTOR_TYPE,
  SCAN_STALE_MS,
  effectiveScanStatus,
  isFinishedScanState,
  isScanSource,
  type ConnectorScans,
  type GetScanResponse,
  type ListScansResponse,
  type ScanCounts,
  type ScanFeedNode,
  type ScanFeedNodeKind,
  type ScanFeedResponse,
  type ScanSource,
  type ScanState,
  type SourceScanStatus,
} from './source_scan';
export {
  LEARNED_IN_KINDS,
  LEARNED_IN_DEFAULT_LABELS,
  MAX_LEARNED_IN_CHANGES,
  displayLearnedInLabel,
  learnedInDay,
  learnedInWhen,
  scanConnectorNameFromLabel,
  scanLearnedInLabel,
  type LearnedIn,
  type LearnedInChange,
  type LearnedInChangeKind,
  type LearnedInKind,
  type LearnedInRun,
  type ListLearnedInRunsResponse,
} from './learned_in';
export { isSlackChannelId, parseSlackChannelInput } from './slack_channel';
export { isScheduleOnlyAutomation } from './automation_run';
export { parsePresetSchedule, presetScheduleSchema } from './automation_schedule';
export type { PresetSchedule } from './automation_schedule';

export {
  INVESTIGATION_SUBJECT_TYPES,
  type InvestigationSubjectType,
  INVESTIGATION_TRIGGER_TYPES,
  DEFAULT_INVESTIGATION_TRIGGER_TYPE,
  type InvestigationTriggerType,
} from './workflows/triggers';

export type {
  AlertInvestigationContext,
  AlertSnapshot,
  AlertSnapshotEvaluation,
  AlertSnapshotGroup,
  InvestigationAlertSnapshot,
  InvestigationContext,
  InvestigationNotificationDestination,
  InvestigationSubject,
  V2AlertSnapshot,
} from './schemas';

export {
  alertInvestigationContextSchema,
  alertSnapshotSchema,
  freeFormContextSchema,
  investigationAlertSnapshotSchema,
  investigationNotificationDestinationSchema,
  investigationNotificationDestinationsSchema,
  investigationSubjectSchema,
  MAX_ALERTS_PER_INVESTIGATION,
  MAX_INVESTIGATION_NOTIFICATIONS,
  MAX_V2_ALERT_DATA_LENGTH,
  notificationPhaseSchema,
  v2AlertSnapshotSchema,
} from './schemas';

import type {
  AlertInvestigationContext,
  InvestigationContext,
  InvestigationNotificationDestination,
  InvestigationSubject,
} from './schemas';

export interface StartInvestigationRequest {
  subject: InvestigationSubject;
  /**
   * Optional headline from the caller (significant event title, alert rule name). Accepted for
   * compatibility and passed to the investigation workflow as its `title` input, but not stored
   * as the investigation's title: Agent Builder generates that from the investigation's first
   * round, and UIs name the investigation after its first subject until then.
   */
  title?: string;
  /** What initiated the investigation. */
  trigger_type: InvestigationTriggerType;
  message?: string;
  /** Optional operator guidance for this round, limited to 5,000 characters. */
  instructions?: string;
  /** Optional upper bound for this investigation workflow run, in seconds. */
  timeout_seconds?: number;
  /** Optional chat model connector or inference endpoint id for this run. */
  connector_id?: string;
  context?: InvestigationContext | AlertInvestigationContext;
  /** Destinations receiving investigation lifecycle messages. */
  notificationDestinations?: InvestigationNotificationDestination[];
  /** The Slack thread the investigation is about, so a reply in it continues the investigation. */
  slack_thread?: SlackThreadReference;
}

/** A Slack thread, by the workspace and channel ids and the thread's root message ts. */
export interface SlackThreadReference {
  workspace: string;
  channel: string;
  thread_ts: string;
  /** The Relay's key for the thread, when the event or post came through the Relay. */
  external_conversation_id?: string;
}

/**
 * The key the Relay and Agent Builder identify a Slack thread's conversation by
 * (`origin.external_conversation_id`), which is also the thread's subject id.
 * Channel ids are only unique within a workspace.
 */
export const toSlackThreadKey = ({
  workspace,
  channel,
  threadTs,
}: {
  workspace: string;
  channel: string;
  threadTs: string;
}): string => ['slack', workspace, channel, threadTs].map(encodeURIComponent).join(':');

/**
 * The thread's subject id: the Relay's key when given, otherwise the same key built from the
 * thread's ids.
 */
export const toSlackThreadSubjectId = ({
  workspace,
  channel,
  thread_ts: threadTs,
  external_conversation_id: externalConversationId,
}: SlackThreadReference): string =>
  externalConversationId || toSlackThreadKey({ workspace, channel, threadTs });

export interface StartInvestigationResponse {
  /**
   * The investigation, which is an Agent Builder conversation with this id. A start whose
   * subjects overlap an open investigation continues that one, so the id can be an existing
   * investigation's. The investigation workflow creates the conversation, so for a few seconds
   * after a first start the id may not resolve yet.
   */
  investigation_id: string;
  /** The execution started for an automation, used to follow its investigation after dispatch. */
  execution_id?: string;
}

export const NIGHTSHIFT_INVESTIGATION_AGENT_ID = 'nightshift.investigation';

export const NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID =
  'significant-events.decision-tree-reinforcement';

/** Answers one telemetry question from the sandbox without running an investigation. */
export const NIGHTSHIFT_ASSISTANT_AGENT_ID = 'nightshift.assistant';

/** Bound for investigation ids, concurrency keys, and other keyword-sized strings. */
export const MAX_KEYWORD_LENGTH = 500;

export const DEFAULT_MANUAL_INVESTIGATION_SUBJECT_ID = 'manual';

/** Counts of investigations at each severity tier, zero-filled for all four tiers. */
export type SeverityCounts = Record<Severity, number>;

export {
  WIKI_AI_INDEX_ID,
  WIKI_AI_INDEX_DEST,
  WIKI_ENTITY_TYPES,
  WIKI_PAGE_STATUSES,
  WIKI_LIST_CEILING,
  WIKI_ENTITY_TYPE_BUCKETS,
  type WikiEntityType,
  type WikiPageStatus,
  type WikiPageSummary,
  type WikiPage,
  type WikiEvidence,
  type WikiStats,
  type ListWikiPagesResponse,
  type GetWikiPageResponse,
} from './wiki';

export {
  NIGHTSHIFT_INVESTIGATION_LOCATOR_ID,
  NIGHTSHIFT_SEARCH_QUERY_PARAM,
  NIGHTSHIFT_SEVERITY_QUERY_PARAM,
  NIGHTSHIFT_INVESTIGATION_ID_QUERY_PARAM,
  InvestigationLocatorDefinition,
  type InvestigationLocatorParams,
  type InvestigationLocator,
} from './locators';

export {
  SANDBOX_CONNECTORS_API_PATH,
  SANDBOX_CONNECTOR_TYPES_API_PATH,
  type SandboxConnector,
  type GetSandboxConnectorsResponse,
  type SandboxConnectorType,
  type GetSandboxConnectorTypesResponse,
} from './sandbox_connectors';

export {
  SANDBOX_ALLOWLIST_API_PATH,
  MAX_SANDBOX_ALLOWLIST_HOSTS,
  MAX_SANDBOX_ALLOWLIST_HOST_LENGTH,
  MAX_SANDBOX_ALLOWLIST_RULE_LENGTH,
  MAX_SANDBOX_ALLOWLIST_RAW_HOST_LENGTH,
  normalizeSandboxAllowlistHost,
  validateSandboxAllowlist,
  type SandboxAllowlistHostResult,
  type SandboxAllowlistValidation,
  type GetSandboxAllowlistResponse,
  type PutSandboxAllowlistRequest,
  type PutSandboxAllowlistResponse,
} from './sandbox_allowlist';
export {
  CUSTOM_CONTEXT_API_PATH,
  MAX_CUSTOM_CONTEXT_SNIPPET_LENGTH,
  MAX_CUSTOM_CONTEXT_SNIPPETS,
  MAX_CUSTOM_CONTEXT_TOTAL_LENGTH,
  MAX_CUSTOM_CONTEXT_SNIPPET_ID_LENGTH,
  MAX_CUSTOM_CONTEXT_AUTHOR_NAME_LENGTH,
  MAX_CUSTOM_CONTEXT_VERSION_LENGTH,
  formatCustomContextInstructions,
  type CustomContextSnippet,
  type CustomContextSnippetInput,
  type GetCustomContextResponse,
  type PutCustomContextRequest,
  type PutCustomContextResponse,
} from './custom_context';

export {
  ONBOARDING_SUGGESTION_SOURCES,
  MAX_ONBOARDING_SUGGESTIONS,
  MAX_ONBOARDING_SUGGESTION_TITLE_LENGTH,
  MAX_ONBOARDING_SUGGESTION_PROMPT_LENGTH,
  MAX_ONBOARDING_SUGGESTION_RATIONALE_LENGTH,
  type OnboardingSuggestion,
  type OnboardingSuggestionSource,
  type OnboardingSuggestionsStatus,
  type OnboardingSuggestionsExecution,
  type GetOnboardingResponse,
  type EnableOnboardingResponse,
  type StartOnboardingSuggestionsResponse,
} from './onboarding';

export {
  DECISION_TREE_AI_INDEX_ID,
  DECISION_TREE_AI_INDEX_DEST,
  DECISION_TREE_TAG,
  DECISION_TREE_DOC_TYPES,
  type DecisionTreeDocType,
  type DecisionTreeStatus,
  type DecisionTreeSummary,
  type DecisionTreeDetail,
  type DecisionTreeVersionSummary,
  type DecisionTreeVersionDetail,
  type DecisionTreeStats,
  type ListDecisionTreesResponse,
  type GetDecisionTreeResponse,
  type ListDecisionTreeVersionsResponse,
  type GetDecisionTreeVersionResponse,
  type GetDecisionTreesAvailabilityResponse,
} from './decision_trees';

export {
  MEMORY_INDEX,
  MEMORY_ARCHIVE_REASONS,
  MEMORY_FILTERS,
  type MemoryArchiveReason,
  type MemoryFilter,
  type MemoryPage,
  type MemoryPageSummary,
  type MemoryStats,
  type ListMemoryPagesResponse,
  type GetMemoryPageResponse,
  type MemoryPageRevision,
  type StoredMemoryPage,
} from './memory';

export {
  canonicalizeTag,
  canonicalizeTags,
  MAX_MEMORY_TAG_LENGTH,
  MAX_MEMORY_TAGS_PER_PAGE,
} from './memory_tags';

export {
  INVESTIGATION_STARTED_TRIGGER_ID,
  INVESTIGATION_COMPLETED_TRIGGER_ID,
  INVESTIGATION_FAILED_TRIGGER_ID,
  type InvestigationsTriggerId,
  type InvestigationsTriggerPayloadMap,
  type InvestigationsTriggerBasePayload,
  type InvestigationCompletedTriggerPayload,
  type InvestigationFailedTriggerPayload,
} from './workflows/triggers';
export type {
  EnableInvestigatorServiceAccountBody,
  InvestigatorServiceAccountStatus,
  NightshiftBoundWorkflowStatus,
  NightshiftServiceAccountInfo,
  NightshiftUnboundAutomation,
} from './service_account';

export {
  KNOWLEDGE_PURGE_CONFIRMATION,
  KNOWLEDGE_PURGE_SCOPES,
  MAX_PURGE_INVESTIGATIONS,
  emptyPurgeCounts,
  type KnowledgePurgeCounts,
  type KnowledgePurgeInvestigation,
  type KnowledgePurgePreview,
  type KnowledgePurgeResult,
  type KnowledgePurgeScope,
  type KnowledgePurgeStatus,
  KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES,
} from './purge';

export {
  DEFAULT_INVESTIGATION_QUOTA_LIMITS,
  DEFAULT_INVESTIGATION_QUOTA_SETTINGS,
  INVESTIGATION_QUOTA_GROUPS,
  isInvestigationQuotaReached,
  type InvestigationQuotaCounts,
  type InvestigationQuotaGroup,
  type InvestigationQuotaLimits,
  type InvestigationQuotaSettings,
  type InvestigationQuotasResponse,
  type InvestigationQuotasUpdate,
} from './investigation_quotas';
export {
  freshness,
  AGEING_DAYS,
  CURRENT_DAYS,
  KEEP_CURRENT_DAYS,
  type Freshness,
  type FreshnessInput,
  type FreshnessResult,
} from './ownership/freshness';
export {
  OWNERSHIP_STATUSES,
  SERVICE_FIELDS,
  SERVICE_KINDS,
  TEAM_FIELDS,
  isAccepted,
  SEEN_IN_ELASTICSEARCH,
  EVIDENCE_SOURCES,
  MAX_SUMMARY_LENGTH,
  normalizeEvidenceSource,
  splitServices,
  teamSlug,
  aliasName,
  exactMatchReason,
  isGenericName,
  isSignificantToken,
  normalizeEntityName,
  MAX_LINKED_OBSERVATIONS,
  NIGHTSHIFT_EVIDENCE_SOURCE,
  type NormalizedEntityName,
  type LinkedObservation,
  type SameAsSuggestion,
  type WeaveCounts,
  type WeaveFields,
  type FieldMeta,
  type FieldSuggestion,
  type KeepCurrent,
  type LastSet,
  type Observation,
  type RecordMark,
  type SeenInData,
  type SeenInSource,
  type ServiceLocation,
  MAX_SERVICE_LOCATIONS,
  type SeenSignal,
  type WikiLinks,
  type ServiceField,
  type ServiceKind,
  type ServiceRecord,
  type TeamField,
  type ListTeamsResponse,
  type OwnershipPurgeCounts,
  OWNERSHIP_PURGE_CONFIRMATION,
  inferEvidenceSourceFromUrl,
  inferEvidenceSourceFromText,
  type LegacyOwnedService as OwnedService,
  type LegacyOwnershipStatus,
  type LegacyTeam as Team,
  type OwnedService as OwnershipOwnedService,
  type OwnershipChange,
  type OwnershipStatus,
  type ServiceOwnerResponse,
  type Team as OwnershipTeam,
  type TeamDestinations,
} from './ownership';
