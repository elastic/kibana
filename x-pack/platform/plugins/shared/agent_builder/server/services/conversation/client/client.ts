/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type {
  GetResponse,
  SortResults,
  QueryDslQueryContainer,
  Refresh,
} from '@elastic/elasticsearch/lib/api/types';
import { OccWriter, isElasticsearchWriteConflict } from '@kbn/occ';
import type { Logger, ElasticsearchClient } from '@kbn/core/server';
import type {
  ConversationGetOptions,
  ConversationListOptions,
  ConversationListResult,
  ConversationOrigin,
  ConversationRoundAuthor,
  ConversationRoundAuthorDecoration,
  ConversationUpdatedTriggerEvent,
  ConversationWriteSource,
  FeedbackChipId,
  ThreadListResult,
} from '@kbn/agent-builder-common';
import {
  type ActivityEvent,
  type ConversationEvent,
  type CurrentUser,
  type UserIdAndName,
  type Conversation,
  type ConversationAccessControl,
  type ConversationAccessControlEntry,
  type ConversationAccessControlEntryInput,
  type ConversationAddEventInput,
  CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES,
  CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH,
  CONVERSATION_SCHEMA_VERSION,
  CONVERSATION_TITLE_MAX_LENGTH,
  ConversationAccessControlMode,
  isConversationAccessControlRole,
  isPublicConversation,
  isSteerMessageEvent,
  normalizeConversationAccessControl,
  toConversationPrincipal,
  createBackgroundExecutionAlreadyReportedError,
  createBadRequestError,
  createConversationAlreadyExistsError,
  createConversationAwaitingPromptError,
  createConversationBusyError,
  createConversationNotFoundError,
  createConversationNotSteerableError,
  createConversationWriteConflictError,
  createInternalError,
  createNoActiveExecutionError,
  createTooManyPendingSteersError,
  isAgentNotFoundError,
  isAgentUnavailableError,
  isAttachmentEvent,
  isConversationNotFoundError,
  isExecutionTerminalEvent,
  pendingSteersFor,
  STEERS_PER_RUN_MAX,
  TimelineEventType,
  ConversationParentRelation,
  isThread,
  type UserMessageEvent,
} from '@kbn/agent-builder-common';
import type { ConversationInternalState } from '@kbn/agent-builder-common/chat';
import type {
  ConversationSearchOptions,
  ConversationWithoutRounds,
  SerializedMetadataValue,
  MetadataFieldValue,
} from '@kbn/agent-builder-common';
import type { ReportConversationFieldsChangedParams } from '@kbn/agent-builder-common/telemetry/agent_builder_events';
import type {
  ConversationWithPermissions,
  ConversationWithoutRoundsWithPermissions,
  ListThreadsResponse,
  UpdateConversationAccessControlRequestBody,
} from '../../../../common/http_api/conversations';
import type { AgentRegistry } from '../../agents/agent_registry';
import {
  buildOwnedConversationFilter,
  buildPinnedFilter,
  buildReadAccessFilter,
  hasConversationConverseAccess,
  hasConversationDeleteAccess,
  hasConversationFeedbackAccess,
  hasConversationOwnerAccess,
  hasConversationRenameAccess,
  hasConversationUpdateAccessControlAccess,
  type ConversationAccess,
} from '../access_control';
import type {
  AppendEventsRequest,
  AppendSteerRequest,
  AppendSteerResult,
  ConversationWithVersion,
  ActiveExecutionUpdate,
  ConversationCreateRequest,
  ConversationUpdatableFields,
  ConversationUpdateRequest,
  ConversationWriteOptions,
  NormalizedConversation,
  ReplaceRoundEventsRequest,
  CreateThreadRequest,
} from './types';
import { createSpaceDslFilter, isDefaultSpace } from '../../../utils/spaces';
import { SteerSignal } from './steer_signals';
import {
  ConversationBusySignal,
  applyActiveExecutionUpdate,
  isAcquireActiveExecution,
  isActiveExecutionUpdateNoop,
  isExecutionStale,
  readHeldExecution,
  toActiveExecution,
} from './active_execution';
import { getPendingResumeRound } from '../../execution/utils/pending_round';
import type { AgentExecutionClient } from '../../execution/persistence';
import {
  MAX_CONVERSATIONS_PER_PAGE,
  MAX_CONVERSATION_SEARCH_PER_PAGE,
  MAX_RESULT_WINDOW,
} from '../../../../common/constants';
import { buildConversationIdsFilter } from './build_ids_filter';
import { isVersionConflictError } from '../../../utils/is_version_conflict_error';
import type { ConversationProperties, ConversationStorage } from './storage';
import { agentActor } from './rounds_to_events';
import { eventsToRounds } from './events_to_rounds';
import {
  type ActivityContext,
  type ActivityEnvelope,
  accessControlChangeEvents,
  conversationCreatedEvent,
  metadataUpdatedEvent,
  metadataUpdatedEvents,
  titleUpdatedEvents,
} from './activity_events';
import { conversationIndexName, createStorage } from './storage';

export type { ActivityContext } from './activity_events';
import { getTemplate } from '../templates/registry';
import { validateTemplateDefaults, validateMetadataUpdate } from '../templates/validation';
import { serializeMetadataValue, buildMetadataFromTemplate } from '../templates/serialize';
import { keepStoredAgentMessages, reconcileAttachments } from './round_writes';
import { applyReadByUpdate, isReadByUser, updateReadBy } from './read_by';
import { isPinnedByUser, updatePinnedBy } from './pinned_by';
import { buildSearchSort, compileConversationFilter } from '../search';
import {
  fromEs,
  fromEsWithoutRounds,
  toEs,
  toConversationResponse,
  toConversationResponseFromDocument,
  createRequestToEs,
  isConversationDocument,
  toResponseConversation,
  updateConversation,
  type Document,
  toConversationListResult,
} from './converters';
import { currentUserActor } from './rounds_to_events';
import {
  buildThreadsOfParentConversationsFilter,
  copyForThread,
  excludeThreadsFilter,
  assertIsNotThread,
  threadCreatedEvent,
  threadLimitError,
  threadStartedEvent,
  toThread,
  toThreadSummary,
  THREAD_SOURCE_FIELDS,
  THREAD_SUMMARY_SOURCE_FIELDS,
  THREADS_PER_LIST_ROW_MAX,
  THREADS_PER_PARENT_MAX,
  threadWithoutParentHistory,
} from './threads';
import type {
  ConversationMetadataPatchedPayload,
  ScopedConversationEventEmitter,
} from '../../../workflows/triggers/conversation_event_bus';
import {
  describeConversationWrite,
  diffMetadata,
} from '../../../workflows/triggers/describe_conversation_write';
import type { ThreadCreatedParams } from '../../../telemetry/analytics_service';
import { describeConversationFieldsChanged } from '../../../telemetry/describe_conversation_fields_changed';
import type { ConversationEventsServiceStart } from '../../conversation_events';
import {
  materializeConversationEvents,
  validateConversationEvents,
} from '../../conversation_events';

/**
 * Whether a write is reported to `ai.conversation.updated`. `source` is required unless the
 * write explicitly opts out with `emit: false`.
 */
type ConversationWriteEmission =
  | { source: ConversationWriteSource; emit?: true }
  | { emit: false; source?: never };

export interface ConversationClient {
  get(
    conversationId: string,
    options?: ConversationGetOptions
  ): Promise<ConversationWithPermissions>;
  getWithVersion(conversationId: string): Promise<ConversationWithVersion>;
  peekVersion(conversationId: string): Promise<{ seqNo: number; primaryTerm: number }>;
  /** Atomically validates the active execution and appends an idempotent steer. */
  appendSteer(
    request: AppendSteerRequest,
    options: ConversationWriteOptions
  ): Promise<AppendSteerResult>;
  exists(conversationId: string): Promise<boolean>;
  getByOrigin(origin: ConversationOrigin): Promise<Conversation | undefined>;
  create(
    conversation: ConversationCreateRequest,
    options: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<ConversationWithPermissions>;
  createThread(
    request: CreateThreadRequest,
    options: ConversationWriteOptions
  ): Promise<ConversationWithPermissions>;
  listThreads(parentConversationId: string): Promise<ListThreadsResponse>;
  update(
    conversation: ConversationUpdateRequest,
    options: ConversationWriteOptions & {
      access?: ConversationAccess;
      retryOnConflict?: boolean;
      activity?: ActivityContext;
      /** Changes the active execution in the same write. */
      activeExecution?: ActiveExecutionUpdate;
    }
  ): Promise<Conversation>;
  appendEvents(
    request: AppendEventsRequest,
    options: ConversationWriteOptions & {
      access?: ConversationAccess;
      /** Defaults to `wait_for`, so list searches made after the write see it. */
      refresh?: Refresh;
    }
  ): Promise<Conversation>;
  addCustomEvents(
    request: { id: string; events: ConversationAddEventInput[] },
    options: ConversationWriteOptions
  ): Promise<ConversationEvent[]>;
  replaceRoundEvents(
    request: ReplaceRoundEventsRequest,
    options: ConversationWriteOptions & { access?: ConversationAccess }
  ): Promise<Conversation>;
  markRead(conversationId: string, read: boolean): Promise<Conversation>;
  setPinned(conversationId: string, pinned: boolean): Promise<Conversation>;
  updateRoundFeedback(
    conversationId: string,
    executionId: string,
    feedback: { vote: 'up' | 'down' | null; chips?: FeedbackChipId[]; comment?: string }
  ): Promise<void>;
  list(options?: ConversationListOptions): Promise<ConversationListResult>;
  bulkGet(ids: string[]): Promise<Map<string, ConversationWithoutRoundsWithPermissions>>;
  search(options: ConversationSearchOptions): Promise<ConversationListResult>;
  delete(conversationId: string): Promise<boolean>;
  updateAccessControl(
    conversationId: string,
    update: UpdateConversationAccessControlRequestBody,
    options: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<ConversationAccessControl>;
  /**
   * Adds entries to a private conversation's ACL without removing existing entries or
   * changing the access mode. A no-op for public conversations. Existing entries are left
   * unchanged — even when the requested role differs; role changes go through
   * `updateAccessControl` (owner-only). Safe to call with `access: 'converse'` so
   * collaborators can add new members when assigning.
   */
  addAccessControlEntries(
    conversationId: string,
    entries: ConversationAccessControlEntryInput[],
    options: ConversationWriteOptions & { access?: ConversationAccess; activity?: ActivityContext }
  ): Promise<Conversation>;
  /**
   * Removes principals from a private conversation's ACL. A no-op for public conversations,
   * or when none of the requested principals are present. Never changes the access mode or
   * removes the owner. Safe to call with `access: 'converse'` so assignees can revoke their
   * own (or others') access when un-assigning.
   */
  removeAccessControlEntries(
    conversationId: string,
    principals: Array<Pick<ConversationAccessControlEntryInput, 'type' | 'id'>>,
    options: ConversationWriteOptions & { access?: ConversationAccess; activity?: ActivityContext }
  ): Promise<Conversation>;
  applyTemplate(
    conversationId: string,
    templateId: string,
    options: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<Conversation>;
  patchMetadata(
    conversationId: string,
    updates: Record<string, unknown>,
    options: ConversationWriteOptions & {
      access?: ConversationAccess;
      activity?: ActivityContext;
      refresh?: Refresh;
    }
  ): Promise<{ conversation: Conversation; changedFields: string[] }>;
  getUser(): CurrentUser;
  getAuthor(
    originAuthor?: ConversationRoundAuthor,
    decoration?: ConversationRoundAuthorDecoration
  ): ConversationRoundAuthor | undefined;
}

/**
 * Caps `title` at the stored bound. HTTP routes already validate it, but server-side callers
 * (LLM title generation in particular) do not, so enforce it here to cover every write path.
 */
const withBoundedTitle = <T extends { title?: string }>(fields: T): T =>
  fields.title === undefined
    ? fields
    : { ...fields, title: fields.title.slice(0, CONVERSATION_TITLE_MAX_LENGTH) };

/** `_source` allowlist shared by every conversation query that returns list rows (no rounds). */
const CONVERSATION_LIST_SOURCE_FIELDS = [
  'agent_id',
  'user_id',
  'user_name',
  'user_type',
  'title',
  'created_at',
  'updated_at',
  'status',
  'read',
  'read_by',
  'pinned',
  'pinned_by',
  'read_only',
  'access_control',
  'origin',
  'workspace_id',
  'template_id',
  'template_version',
  'metadata',
  'attachments.id',
  'attachments.type',
  'attachments.active',
];

const CONVERSATION_BULK_GET_SOURCE_FIELDS = [
  ...CONVERSATION_LIST_SOURCE_FIELDS,
  'parent_conversation',
];

export type OnConversationCreated = (params: { conversationId: string; agentId: string }) => void;

export const createClient = ({
  space,
  logger,
  esClient,
  executionClient,
  user,
  runAs,
  agentRegistry,
  conversationEvents,
  eventEmitter,
  onConversationCreated,
  reportFieldsChange,
  reportThreadCreated,
}: {
  space: string;
  logger: Logger;
  esClient: ElasticsearchClient;
  executionClient: AgentExecutionClient;
  user: CurrentUser;
  /** Service account the execution runs as; see `GetAgentOptions.runAs`. */
  runAs?: string;
  agentRegistry: AgentRegistry;
  conversationEvents: ConversationEventsServiceStart;
  eventEmitter?: ScopedConversationEventEmitter;
  onConversationCreated?: OnConversationCreated;
  reportFieldsChange?: ConversationFieldsChangeReporter;
  reportThreadCreated?: ThreadCreatedReporter;
}): ConversationClient => {
  const storage = createStorage({ logger, esClient });
  return new ConversationClientImpl({
    storage,
    esClient,
    executionClient,
    user,
    runAs,
    space,
    agentRegistry,
    conversationEvents,
    logger,
    eventEmitter,
    onConversationCreated,
    reportFieldsChange,
    reportThreadCreated,
  });
};

/** Receives the template fields, opted in with `report_changes`, that one write changed. */
export type ConversationFieldsChangeReporter = (
  params: ReportConversationFieldsChangedParams
) => void;

/** Receives each thread once it is stored and recorded on its parent. */
export type ThreadCreatedReporter = (params: ThreadCreatedParams) => void;

/**
 * Thrown from inside an OCC `fields` callback to turn the write into a no-op: the stored document
 * is returned as is. Used by the terminal guard of events writes (`skipIfTerminalExistsFor`).
 */
const WRITE_SKIPPED = Symbol('conversation write skipped');
interface WriteSkipped {
  [WRITE_SKIPPED]: true;
  current: NormalizedConversation;
}
const skipWrite = (current: NormalizedConversation): WriteSkipped => ({
  [WRITE_SKIPPED]: true,
  current,
});
const isWriteSkipped = (value: unknown): value is WriteSkipped =>
  typeof value === 'object' && value !== null && WRITE_SKIPPED in value;

// Thrown from inside an OCC `fields` callback; the 409 error it becomes would be retried as a conflict.
const BACKGROUND_EXECUTION_NOT_PENDING = Symbol('background execution not pending');
interface BackgroundExecutionNotPending {
  [BACKGROUND_EXECUTION_NOT_PENDING]: true;
  executionId: string;
}
const backgroundExecutionNotPending = (executionId: string): BackgroundExecutionNotPending => ({
  [BACKGROUND_EXECUTION_NOT_PENDING]: true,
  executionId,
});
const isBackgroundExecutionNotPending = (value: unknown): value is BackgroundExecutionNotPending =>
  typeof value === 'object' && value !== null && BACKGROUND_EXECUTION_NOT_PENDING in value;

const consumeBackgroundExecution = (
  current: NormalizedConversation,
  executionId: string,
  acquiring: boolean
): ConversationInternalState | undefined => {
  const { state: stored, active_execution: held, execution } = current;
  // A live holder may report this child itself and writes its in-memory state back when it ends,
  // so it answers busy, through the acquire when there is one.
  if (held && !acquiring && !isExecutionStale(execution)) {
    throw new ConversationBusySignal(held.execution_id);
  }
  if (!stored?.background_executions?.[executionId]) {
    // A held conversation has not stored its state yet; a dead holder's state is never coming.
    if (held) {
      return undefined;
    }
    throw backgroundExecutionNotPending(executionId);
  }
  const { [executionId]: consumed, ...remaining } = stored.background_executions;
  return { ...stored, background_executions: remaining };
};

/** True when the stored events already end `executionId` with a terminal lifecycle event. */
const hasTerminalEventFor = (current: NormalizedConversation, executionId: string): boolean =>
  (current.events ?? []).some(
    (event) => isExecutionTerminalEvent(event) && event.execution_id === executionId
  );

/**
 * Appends activity to the stored events, or touches nothing when there is none: a no-op write
 * must not promote a legacy document. The stored rounds are passed through so the write does not
 * re-fold them from events, which carry no round feedback.
 */
const withActivityEvents = (
  current: NormalizedConversation,
  activity: ActivityEvent[]
): Pick<ConversationUpdatableFields, 'events' | 'schema_version' | 'rounds'> =>
  activity.length === 0
    ? {}
    : {
        events: [...(current.events ?? []), ...activity],
        schema_version: CONVERSATION_SCHEMA_VERSION,
        rounds: current.rounds,
      };

const storedTemplateRef = (current: Pick<Conversation, 'template_id' | 'template_version'>) => ({
  ...(current.template_id !== undefined ? { template_id: current.template_id } : {}),
  ...(current.template_version !== undefined ? { template_version: current.template_version } : {}),
});

/** The execution a generated title belongs to: the terminal being written, else the guard's. */
const generatedTitleExecutionId = (
  events: ConversationEvent[],
  skipIfTerminalExistsFor: string | undefined
): string | undefined =>
  skipIfTerminalExistsFor ?? events.filter(isExecutionTerminalEvent).at(-1)?.execution_id;

class ConversationClientImpl implements ConversationClient {
  private readonly space: string;
  private readonly storage: ConversationStorage;
  private readonly esClient: ElasticsearchClient;
  private readonly executionClient: AgentExecutionClient;
  private readonly user: CurrentUser;
  private readonly runAs?: string;
  private readonly agentRegistry: AgentRegistry;
  private readonly conversationEvents: ConversationEventsServiceStart;
  private readonly logger: Logger;
  private readonly eventEmitter?: ScopedConversationEventEmitter;
  private readonly onConversationCreated?: OnConversationCreated;
  private readonly reportFieldsChange?: ConversationFieldsChangeReporter;
  private readonly reportThreadCreated?: ThreadCreatedReporter;

  constructor({
    storage,
    esClient,
    executionClient,
    user,
    runAs,
    space,
    agentRegistry,
    conversationEvents,
    logger,
    eventEmitter,
    onConversationCreated,
    reportFieldsChange,
    reportThreadCreated,
  }: {
    storage: ConversationStorage;
    esClient: ElasticsearchClient;
    executionClient: AgentExecutionClient;
    user: CurrentUser;
    runAs?: string;
    space: string;
    agentRegistry: AgentRegistry;
    conversationEvents: ConversationEventsServiceStart;
    logger: Logger;
    eventEmitter?: ScopedConversationEventEmitter;
    onConversationCreated?: OnConversationCreated;
    reportFieldsChange?: ConversationFieldsChangeReporter;
    reportThreadCreated?: ThreadCreatedReporter;
  }) {
    this.storage = storage;
    this.esClient = esClient;
    this.executionClient = executionClient;
    this.user = user;
    this.runAs = runAs;
    this.space = space;
    this.agentRegistry = agentRegistry;
    this.conversationEvents = conversationEvents;
    this.logger = logger;
    this.eventEmitter = eventEmitter;
    this.onConversationCreated = onConversationCreated;
    this.reportFieldsChange = reportFieldsChange;
    this.reportThreadCreated = reportThreadCreated;
  }

  /** The agent's `title_updated` for a title generated by a run; empty when absent or unchanged. */
  private generatedTitleEvents({
    current,
    title,
    events,
    skipIfTerminalExistsFor,
    createdAt,
  }: {
    current: NormalizedConversation;
    title: string | undefined;
    events: ConversationEvent[];
    skipIfTerminalExistsFor: string | undefined;
    createdAt: string;
  }): ActivityEvent[] {
    if (title === undefined) {
      return [];
    }
    const executionId = generatedTitleExecutionId(events, skipIfTerminalExistsFor);
    return titleUpdatedEvents(
      { previous_title: current.title, title },
      {
        actor: agentActor(current),
        created_at: createdAt,
        ...(executionId !== undefined ? { execution_id: executionId } : {}),
      }
    );
  }

  /** The caller's attribution, else `defaultUser` (the current user unless overridden). */
  private activityEnvelope(
    activity: ActivityContext | undefined,
    createdAt: string = new Date().toISOString(),
    defaultUser: UserIdAndName = this.getUser()
  ): ActivityEnvelope {
    return {
      actor: activity?.actor ?? currentUserActor(defaultUser),
      created_at: createdAt,
      ...(activity?.execution_id !== undefined ? { execution_id: activity.execution_id } : {}),
    };
  }

  /**
   * Notifies the attachment-events listener with the attachment events that were just persisted.
   * Best-effort: listener failures are logged and never fail the write.
   */
  private notifyAttachmentEvents(conversationId: string, writtenEvents: ConversationEvent[]): void {
    if (!this.eventEmitter) {
      return;
    }
    const attachmentEvents = writtenEvents
      .filter(isAttachmentEvent)
      .filter((event) => !event.data.hidden);
    if (attachmentEvents.length === 0) {
      return;
    }
    try {
      this.eventEmitter.emitAttachmentEvents({ conversationId, events: attachmentEvents });
    } catch (error) {
      this.logger.warn(
        `Failed to notify attachment events for conversation "${conversationId}": ${error}`
      );
    }
  }

  /**
   * Notifies the conversation-updated listener with the description of a successful write.
   * Best-effort: the event is built lazily inside the guard, so failures to describe the write
   * or to emit the event are logged and never fail the (already persisted) write.
   */
  private notifyConversationUpdated(
    conversationId: string,
    describe: () => ConversationUpdatedTriggerEvent | undefined
  ): void {
    if (!this.eventEmitter) {
      return;
    }
    try {
      const event = describe();
      if (event) {
        this.eventEmitter.emitConversationUpdated(event);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to notify conversation update for conversation "${conversationId}": ${error}`
      );
    }
  }

  /**
   * Notifies the metadata-patched listener with the fields that were just persisted.
   * Best-effort: listener failures are logged and never fail the write.
   */
  private notifyMetadataPatched(payload: ConversationMetadataPatchedPayload): void {
    if (!this.eventEmitter || payload.changedFields.length === 0) {
      return;
    }
    try {
      this.eventEmitter.emitMetadataPatched(payload);
    } catch (error) {
      this.logger.warn(
        `Failed to notify metadata patched for conversation "${payload.conversationId}": ${error}`
      );
    }
  }

  /**
   * Reports the `report_changes` template fields a successful write changed, as one event.
   * Best-effort: the changes are described lazily inside the guard, so failures are logged and
   * never fail the (already persisted) write.
   */
  private notifyFieldChanges(
    conversationId: string,
    describe: () => ReportConversationFieldsChangedParams | undefined
  ): void {
    const { reportFieldsChange } = this;
    if (!reportFieldsChange) {
      return;
    }
    try {
      const params = describe();
      if (params) {
        reportFieldsChange(params);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to report field changes for conversation "${conversationId}": ${error}`
      );
    }
  }

  async list(options: ConversationListOptions = {}): Promise<ConversationListResult> {
    const {
      agentId,
      page = 1,
      perPage = MAX_CONVERSATIONS_PER_PAGE,
      sortOrder = 'desc',
      pinned,
      includeThreads = false,
    } = options;

    const agentIds = await this.resolveAccessibleAgentIds(agentId);
    if (agentIds.length === 0) {
      return { results: [], total: 0 };
    }

    const pinnedFilter = buildPinnedFilter({ user: this.getUser(), pinned });

    const response = await this.storage.getClient().search({
      // Cap at MAX_RESULT_WINDOW: anything beyond is unreachable via offset pagination.
      track_total_hits: MAX_RESULT_WINDOW,
      from: (page - 1) * perPage,
      size: perPage,
      sort: [{ updated_at: { order: sortOrder } }, { created_at: { order: sortOrder } }],
      seq_no_primary_term: true,
      _source: CONVERSATION_LIST_SOURCE_FIELDS,
      query: {
        bool: {
          filter: [...this.buildBaseFilters(agentIds), ...pinnedFilter],
        },
      },
    });

    const { results, total } = toConversationListResult({
      response,
      user: this.getUser(),
      resolveTemplate: getTemplate,
    });

    if (!includeThreads || results.length === 0) {
      return { results, total };
    }

    const threadsByParentConversation = await this.searchThreadsOfParentConversations(results);

    return {
      results: results.map((conversation) => ({
        ...conversation,
        threads: threadsByParentConversation.get(conversation.id) ?? { results: [], total: 0 },
      })),
      total,
    };
  }

  async bulkGet(ids: string[]): Promise<Map<string, ConversationWithoutRoundsWithPermissions>> {
    if (ids.length === 0) {
      return new Map();
    }

    const idsFilter = buildConversationIdsFilter(ids);

    const agentIds = await this.resolveAccessibleAgentIds();
    if (agentIds.length === 0) {
      return new Map();
    }

    const response = await this.storage.getClient().search({
      size: ids.length,
      track_total_hits: false,
      seq_no_primary_term: true,
      _source: CONVERSATION_BULK_GET_SOURCE_FIELDS,
      query: {
        bool: {
          filter: [
            ...this.buildBaseFilters(agentIds, { includeSubAgentConversations: true }),
            excludeThreadsFilter,
            idsFilter,
          ],
        },
      },
    });

    const { results } = toConversationListResult({
      response,
      user: this.getUser(),
      resolveTemplate: getTemplate,
    });

    return new Map(results.map((conversation) => [conversation.id, conversation]));
  }

  async search(options: ConversationSearchOptions): Promise<ConversationListResult> {
    const {
      query,
      filter,
      sort,
      agentId,
      page = 1,
      perPage = MAX_CONVERSATION_SEARCH_PER_PAGE,
    } = options;

    const compiledFilter = compileConversationFilter(filter);

    const agentIds = await this.resolveAccessibleAgentIds(agentId);
    if (agentIds.length === 0) {
      return { results: [], total: 0 };
    }

    const trimmedQuery = query?.trim();
    const titleMatch = trimmedQuery
      ? [
          {
            bool: {
              should: [
                {
                  match_bool_prefix: {
                    title: { query: trimmedQuery, operator: 'and' as const },
                  },
                },
                {
                  prefix: {
                    'title.keyword': { value: trimmedQuery, boost: 2, case_insensitive: true },
                  },
                },
                // Trailing space asserts a word boundary, boosting clean whole-word prefix matches above partial-token ones.
                {
                  prefix: {
                    'title.keyword': {
                      value: trimmedQuery + ' ',
                      boost: 5,
                      case_insensitive: true,
                    },
                  },
                },
              ],
              minimum_should_match: 1,
            },
          },
        ]
      : [];

    const response = await this.storage.getClient().search({
      // Cap at MAX_RESULT_WINDOW: anything beyond is unreachable via offset pagination.
      track_total_hits: MAX_RESULT_WINDOW,
      from: (page - 1) * perPage,
      size: perPage,
      sort: buildSearchSort({ sort, hasQuery: titleMatch.length > 0 }),
      seq_no_primary_term: true,
      _source: CONVERSATION_LIST_SOURCE_FIELDS,
      query: {
        bool: {
          filter: [...this.buildBaseFilters(agentIds), ...(compiledFilter ? [compiledFilter] : [])],
          must: titleMatch,
        },
      },
    });

    return toConversationListResult({
      response,
      user: this.getUser(),
      resolveTemplate: getTemplate,
    });
  }

  /**
   * Resolves the agent IDs to scope a list/search query to. Returns an empty array when the
   * caller has no accessible agents at all, or when a specifically requested `agentId` is not
   * among them — callers treat `[]` as "return an empty result without querying ES".
   */
  private async resolveAccessibleAgentIds(agentId?: string): Promise<string[]> {
    const accessibleAgentIds = await this.agentRegistry.getIds();

    if (accessibleAgentIds.length === 0 || (agentId && !accessibleAgentIds.includes(agentId))) {
      return [];
    }

    return agentId ? [agentId] : accessibleAgentIds;
  }

  /**
   * Filter clauses shared by every conversation list/search query: space scoping and read access.
   * Query-specific filters (e.g. `pinned`, a title match) are appended by the caller.
   */
  private buildBaseFilters(
    agentIds: string[],
    { includeSubAgentConversations = false }: { includeSubAgentConversations?: boolean } = {}
  ): QueryDslQueryContainer[] {
    return [
      createSpaceDslFilter(this.space),
      buildReadAccessFilter({ user: this.getUser(), agentIds }),
      ...(includeSubAgentConversations
        ? []
        : [{ bool: { must_not: [{ exists: { field: 'parent_conversation' } }] } }]),
    ];
  }

  async get(
    conversationId: string,
    { excludeThreadParentHistory = false }: ConversationGetOptions = {}
  ): Promise<ConversationWithPermissions> {
    const { document, authorizingConversation } = await this.getDocumentWithAccess({
      conversationId,
      access: 'converse',
    });

    const conversation = toResponseConversation({
      document,
      user: this.getUser(),
      resolveTemplate: getTemplate,
      authorizingConversation,
    });

    if (!excludeThreadParentHistory || !isThread(conversation)) {
      return conversation;
    }

    return threadWithoutParentHistory(conversation);
  }

  async getWithVersion(conversationId: string): Promise<ConversationWithVersion> {
    const { document } = await this.getDocumentWithAccess({ conversationId, access: 'converse' });
    return {
      conversation: toConversationResponseFromDocument({
        document,
        user: this.getUser(),
        resolveTemplate: getTemplate,
      }),
      seqNo: document._seq_no,
      primaryTerm: document._primary_term,
    };
  }

  async peekVersion(conversationId: string): Promise<{ seqNo: number; primaryTerm: number }> {
    let response: GetResponse<Pick<ConversationProperties, 'space'>>;
    try {
      response = await this.esClient.get<Pick<ConversationProperties, 'space'>>({
        index: conversationIndexName,
        id: conversationId,
        _source_includes: ['space'],
      });
    } catch (err) {
      if (err?.meta?.statusCode === 404 || err?.statusCode === 404) {
        throw createConversationNotFoundError({ conversationId });
      }
      throw err;
    }
    const docSpace = response._source?.space;
    const spaceMatches = isDefaultSpace(this.space)
      ? docSpace === undefined || docSpace === this.space
      : docSpace === this.space;
    if (
      !response.found ||
      !spaceMatches ||
      response._seq_no === undefined ||
      response._primary_term === undefined
    ) {
      throw createConversationNotFoundError({ conversationId });
    }
    return { seqNo: response._seq_no, primaryTerm: response._primary_term };
  }

  async appendSteer(
    { id: conversationId, message, eventId, actor }: AppendSteerRequest,
    { source }: ConversationWriteOptions
  ): Promise<AppendSteerResult> {
    let written: UserMessageEvent | undefined;

    try {
      await this.writeConversation({
        conversationId,
        access: 'converse',
        source,
        peekHeld: true,
        fields: (current) => {
          if (isPublicConversation(current.access_control)) {
            throw new SteerSignal({ kind: 'not_steerable' });
          }
          // A retry is answered first, whatever the run has done since: paused on a prompt or ended.
          const currentEvents = current.events ?? [];
          const stored = currentEvents.find((event) => event.id === eventId);
          if (stored) {
            if (!isSteerMessageEvent(stored) || stored.actor.id !== actor.id) {
              throw new SteerSignal({ kind: 'event_id_taken' });
            }
            throw new SteerSignal({ kind: 'already_stored', event: stored });
          }
          // A live holder is checked first: a resume holds the lock while the stored events still
          // end in the pause it answers. The lock is free only while a round waits on a prompt.
          // The stamp is the holder's timeline id, the one its events carry, so settlement can
          // join the two.
          const held = current.active_execution?.timeline_execution_id;
          if (!held || isExecutionStale(current.execution)) {
            throw new SteerSignal({
              kind:
                getPendingResumeRound(current) !== undefined
                  ? 'awaiting_prompt'
                  : 'no_active_execution',
            });
          }
          // Five per run in total, read or not: what the run has read is in the execution document.
          if (pendingSteersFor(currentEvents, held).length >= STEERS_PER_RUN_MAX) {
            throw new SteerSignal({ kind: 'too_many_pending' });
          }
          written = {
            id: eventId,
            type: TimelineEventType.userMessage,
            created_at: new Date().toISOString(),
            actor,
            data: { message, steer: { execution_id: held } },
          };
          const appended = [...currentEvents, written];
          return {
            events: appended,
            rounds: eventsToRounds(appended),
            schema_version: CONVERSATION_SCHEMA_VERSION,
            // The author has read their own message; everyone else sees the conversation as unread.
            read_by: applyReadByUpdate(current.read_by, { keepForUserId: actor.id }),
          };
        },
      });
    } catch (error) {
      if (!(error instanceof SteerSignal)) {
        throw error;
      }
      const { outcome } = error;
      switch (outcome.kind) {
        case 'already_stored':
          return { event: outcome.event, alreadyStored: true };
        case 'not_steerable':
          throw createConversationNotSteerableError({ conversationId });
        case 'awaiting_prompt':
          throw createConversationAwaitingPromptError({ conversationId });
        case 'no_active_execution':
          throw createNoActiveExecutionError({ conversationId });
        case 'too_many_pending':
          throw createTooManyPendingSteersError({ conversationId });
        case 'event_id_taken':
          throw createBadRequestError(
            `event_id "${eventId}" already names an event that is not a message of yours.`
          );
      }
    }

    if (!written) {
      throw createInternalError(
        `Steer ${eventId} on conversation ${conversationId} was not written`
      );
    }
    return { event: written, alreadyStored: false };
  }

  async updateRoundFeedback(
    conversationId: string,
    executionId: string,
    feedback: { vote: 'up' | 'down' | null; chips?: FeedbackChipId[]; comment?: string }
  ): Promise<void> {
    await this.writeConversation({
      conversationId,
      access: 'feedback',
      emit: false,
      fields: (current) => {
        const existing = current.feedback ?? {};
        if (feedback.vote === null) {
          if (!existing[executionId]) {
            throw skipWrite(current);
          }
          const { [executionId]: _removed, ...remaining } = existing;
          return { feedback: remaining };
        }
        if (!hasTerminalEventFor(current, executionId)) {
          throw createConversationNotFoundError({ conversationId });
        }
        return {
          feedback: {
            ...existing,
            [executionId]: {
              vote: feedback.vote,
              chips: feedback.chips,
              comment: feedback.comment,
              submitted_at: new Date().toISOString(),
            },
          },
        };
      },
    });
  }

  async exists(conversationId: string): Promise<boolean> {
    const document = await this.getDocument(conversationId);

    return document !== undefined;
  }

  async getByOrigin(origin: ConversationOrigin): Promise<Conversation | undefined> {
    const response = await this.storage.getClient().search({
      track_total_hits: false,
      size: 1,
      terminate_after: 1,
      seq_no_primary_term: true,
      query: {
        bool: {
          filter: [
            createSpaceDslFilter(this.space),
            { term: { 'origin.external_conversation_id': origin.external_conversation_id } },
            buildOwnedConversationFilter({ user: this.getUser() }),
          ],
        },
      },
    });

    const hit = response.hits.hits[0];

    if (!hit) {
      return undefined;
    }

    if (!isConversationDocument(hit)) {
      throw createInternalError('Conversation origin search returned an incomplete hit');
    }

    try {
      const { document } = await this.getDocumentWithAccess({
        conversationId: hit._id,
        access: 'converse',
      });

      return toConversationResponseFromDocument({
        document,
        user: this.getUser(),
        resolveTemplate: getTemplate,
      });
    } catch (error) {
      if (isConversationNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async create(
    conversation: ConversationCreateRequest,
    { source, activity }: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<ConversationWithPermissions> {
    const id = conversation.id ?? uuidv4();

    const {
      template_id: templateId,
      activeExecution,
      ...conversationWithoutTemplateId
    } = conversation;

    let resolvedMetadata = conversationWithoutTemplateId.metadata;
    let resolvedTemplateId: string | undefined;
    let resolvedTemplateVersion: number | undefined;
    if (!templateId && resolvedMetadata && Object.keys(resolvedMetadata).length > 0) {
      throw createBadRequestError(
        '`metadata` requires `template_id`: metadata values are validated against the referenced template'
      );
    }
    if (templateId) {
      const template = getTemplate(templateId);
      if (!template) {
        throw createBadRequestError(`Template not found: ${templateId}`);
      }
      validateTemplateDefaults(template);
      // Validate any caller-supplied metadata against the template before merging.
      if (resolvedMetadata && Object.keys(resolvedMetadata).length > 0) {
        validateMetadataUpdate(template.id, template.fields, resolvedMetadata);
      }
      const templateMetadata = buildMetadataFromTemplate(template);
      // Serialize caller-supplied values to string/string[] before merging, just as
      // buildMetadataFromTemplate and patchMetadata do. Without this, a caller passing
      // e.g. { recipients_notified: true } (TOGGLE) writes a raw boolean into the
      // flattened field; deserializeMetadataValue then reads `true === 'true'` → false.
      const serializedCallerMetadata = Object.fromEntries(
        Object.entries(resolvedMetadata ?? {}).map(([key, value]) => {
          const def = template.fields[key];
          return [
            key,
            def ? serializeMetadataValue(value as MetadataFieldValue, def.input_type) : value,
          ];
        })
      );
      resolvedMetadata = { ...templateMetadata, ...serializedCallerMetadata };
      resolvedTemplateId = templateId;
      resolvedTemplateVersion = template.version;
    }

    const normalizedAccessControl = conversationWithoutTemplateId.access_control
      ? {
          access_mode: conversationWithoutTemplateId.access_control.access_mode,
          entries: validateAccessControlEntries({
            entries: conversationWithoutTemplateId.access_control.entries,
            ownerId: this.getUser().id,
            addedAtById: new Map(),
          }),
        }
      : undefined;

    const { createdAt, events, leadingEvents } = this.creationTimeline(conversation, {
      id,
      accessControl: normalizedAccessControl,
      templateId: resolvedTemplateId,
      activity,
    });

    const attributes = createRequestToEs({
      conversation: {
        ...withBoundedTitle(conversationWithoutTemplateId),
        access_control: normalizedAccessControl,
        metadata: resolvedMetadata,
        ...(resolvedTemplateId ? { template_id: resolvedTemplateId } : {}),
        ...(resolvedTemplateVersion !== undefined
          ? { template_version: resolvedTemplateVersion }
          : {}),
        active_execution: activeExecution && toActiveExecution(activeExecution),
        events,
      },
      currentUser: this.getUser(),
      creationDate: new Date(createdAt),
      space: this.space,
      leadingEvents,
    });

    let indexed: { _seq_no?: number; _primary_term?: number };
    try {
      indexed = await this.storage.getClient().index({
        id,
        document: attributes,
        op_type: 'create',
        refresh: true,
      });
    } catch (error) {
      if (isVersionConflictError(error)) {
        throw createConversationAlreadyExistsError({ conversationId: id });
      }

      throw error;
    }

    if (indexed._seq_no === undefined || indexed._primary_term === undefined) {
      throw createInternalError(`Conversation ${id} was indexed without version metadata`);
    }

    // A thread's events are copied from its parent, so none of their attachments are new.
    if (!isThread(conversation)) {
      this.notifyAttachmentEvents(id, events ?? []);
    }

    const seqNo = indexed._seq_no;
    const primaryTerm = indexed._primary_term;
    const readCreated = () =>
      fromEs(
        { _id: id, _source: attributes, _seq_no: seqNo, _primary_term: primaryTerm },
        this.getUser()
      );
    this.notifyConversationUpdated(id, () =>
      describeConversationWrite({ after: readCreated(), source })
    );
    this.notifyFieldChanges(id, () =>
      describeConversationFieldsChanged({
        after: readCreated(),
        resolveTemplate: getTemplate,
        source,
      })
    );
    try {
      this.onConversationCreated?.({ conversationId: id, agentId: conversation.agent_id });
    } catch (error) {
      this.logger.warn(`Failed to notify creation of conversation "${id}": ${error}`);
    }

    return this.get(id);
  }

  async createThread(
    { parentConversationId, threadId, cutEventId, title, entryPoint = 'api' }: CreateThreadRequest,
    { source }: ConversationWriteOptions
  ): Promise<ConversationWithPermissions> {
    const { document } = await this.getDocumentWithAccess({
      conversationId: parentConversationId,
      access: 'converse',
    });
    const parentConversation = fromEs(document, this.getUser());

    assertIsNotThread(parentConversation);

    const { total } = (await this.searchThreads(parentConversationId, 0)).hits;
    const threadCount = typeof total === 'number' ? total : (total?.value ?? 0);

    if (threadCount >= THREADS_PER_PARENT_MAX) {
      throw threadLimitError(parentConversationId);
    }

    const copy = copyForThread(parentConversation, cutEventId);

    const thread = await this.create(
      {
        id: threadId,
        agent_id: parentConversation.agent_id,
        title: title ?? '',
        rounds: copy.rounds,
        events: copy.events,
        parent_conversation: {
          id: parentConversationId,
          relation: ConversationParentRelation.thread,
        },
        ...(copy.compactionSummary
          ? { state: { compaction_summary: copy.compactionSummary } }
          : {}),
      },
      { source }
    );

    const threadCreated = threadCreatedEvent(
      {
        conversation_id: thread.id,
        ...(copy.cutEventId ? { cut_event_id: copy.cutEventId } : {}),
      },
      { created_at: thread.created_at, actor: currentUserActor(this.getUser()) }
    );

    const { id: userId } = this.getUser();

    try {
      await this.appendEvents(
        {
          id: parentConversationId,
          events: [threadCreated],
          ...(userId ? { readBy: { keepForUserId: userId } } : {}),
        },
        { source, access: 'converse', refresh: false }
      );
    } catch (error) {
      await this.deleteDocument(thread.id).catch((deleteError) => {
        this.logger.error(
          `Failed to delete thread ${thread.id} after it could not be recorded on conversation ${parentConversationId}: ${deleteError}`
        );
      });

      throw error;
    }

    this.reportThreadCreated?.({
      threadId: thread.id,
      parentConversationId,
      agentId: thread.agent_id,
      entryPoint,
      cutRoundNumber: copy.rounds.length,
    });

    return threadWithoutParentHistory(thread);
  }

  async update(
    conversationUpdate: ConversationUpdateRequest,
    {
      access = 'owner',
      retryOnConflict = false,
      source,
      activity,
      activeExecution,
    }: ConversationWriteOptions & {
      access?: ConversationAccess;
      retryOnConflict?: boolean;
      activity?: ActivityContext;
      activeExecution?: ActiveExecutionUpdate;
    }
  ): Promise<Conversation> {
    const { id: conversationId, ...fields } = conversationUpdate;
    const envelope = this.activityEnvelope(activity);

    // An update without fields changes no conversation content, so it emits no
    // `ai.conversation.updated`, and writes only to change the active execution.
    const hasFields = Object.keys(fields).length > 0;
    const emission: ConversationWriteEmission = hasFields ? { source } : { emit: false };

    const result = await this.writeConversation({
      conversationId,
      access,
      ...emission,
      ...(retryOnConflict ? {} : { maxRetries: 0 }),
      activeExecution,
      fields: (current) => {
        if (!hasFields && isActiveExecutionUpdateNoop(current, activeExecution)) {
          throw skipWrite(current);
        }

        const bounded = withBoundedTitle(fields);
        const activityEvents: ActivityEvent[] = [
          ...(bounded.title !== undefined
            ? titleUpdatedEvents({ previous_title: current.title, title: bounded.title }, envelope)
            : []),
          ...(bounded.metadata !== undefined
            ? metadataUpdatedEvents(
                {
                  changed_fields: diffMetadata(current.metadata ?? {}, bounded.metadata),
                  ...storedTemplateRef(current),
                },
                envelope
              )
            : []),
        ];
        return { ...bounded, ...withActivityEvents(current, activityEvents) };
      },
    });

    return result;
  }

  async addCustomEvents(
    {
      id,
      events: inputs,
    }: {
      id: string;
      events: ConversationAddEventInput[];
    },
    { source }: ConversationWriteOptions
  ): Promise<ConversationEvent[]> {
    const actor = currentUserActor(this.getUser());
    const validatedEvents = validateConversationEvents(inputs, this.conversationEvents);
    const materialized = materializeConversationEvents({
      events: validatedEvents,
      actor,
      now: new Date(),
    });
    await this.appendEvents({ id, events: materialized }, { source });
    return materialized;
  }

  /** Appends timeline events onto a conversation.*/
  async appendEvents(
    request: AppendEventsRequest,
    {
      access = 'converse',
      source,
      refresh,
    }: ConversationWriteOptions & { access?: ConversationAccess; refresh?: Refresh }
  ): Promise<Conversation> {
    const {
      id: conversationId,
      events,
      title,
      status,
      state,
      attachments,
      workspaceId,
      skipIfTerminalExistsFor,
      activeExecution,
      consumeBackgroundExecution: backgroundExecutionToConsume,
      readBy,
    } = request;
    const createdAt = new Date().toISOString();

    // `fields` may run more than once on OCC retry; the last run is the one that was written.
    let writtenEvents: ConversationEvent[] = [];

    const result = await this.writeConversation({
      conversationId,
      access,
      source,
      refresh,
      activeExecution,
      peekHeld: Boolean(backgroundExecutionToConsume),
      fields: (current) => {
        if (skipIfTerminalExistsFor && hasTerminalEventFor(current, skipIfTerminalExistsFor)) {
          throw skipWrite(current);
        }
        const nextState =
          state ??
          (backgroundExecutionToConsume
            ? consumeBackgroundExecution(
                current,
                backgroundExecutionToConsume,
                isAcquireActiveExecution(activeExecution)
              )
            : undefined);
        const currentEvents = current.events ?? [];
        const existingIds = new Set(currentEvents.map((event) => event.id));
        const newEvents = events.filter((event) => !existingIds.has(event.id));
        writtenEvents = newEvents;
        const appended = [
          ...currentEvents,
          ...newEvents,
          ...this.generatedTitleEvents({
            current,
            title,
            events,
            skipIfTerminalExistsFor,
            createdAt,
          }),
        ];
        return {
          events: appended,
          rounds: eventsToRounds(appended),
          schema_version: CONVERSATION_SCHEMA_VERSION,
          ...(title !== undefined ? { title } : {}),
          ...(status ? { status } : {}),
          ...(nextState ? { state: nextState } : {}),
          ...(attachments
            ? {
                attachments: reconcileAttachments({
                  snapshot: attachments.snapshot,
                  stored: current.attachments ?? [],
                  produced: attachments.produced,
                  storedRounds: current.rounds,
                }),
              }
            : {}),
          ...(workspaceId && !current.workspace_id ? { workspace_id: workspaceId } : {}),
          read_by: applyReadByUpdate(current.read_by, readBy),
        };
      },
    });

    this.notifyAttachmentEvents(result.id, writtenEvents);
    return result;
  }

  async replaceRoundEvents(
    request: ReplaceRoundEventsRequest,
    { access = 'converse', source }: ConversationWriteOptions & { access?: ConversationAccess }
  ): Promise<Conversation> {
    const {
      id: conversationId,
      roundId,
      events,
      title,
      status,
      state,
      attachments,
      workspaceId,
      skipIfTerminalExistsFor,
      activeExecution,
    } = request;
    const roundPrefix = `${roundId}::`;
    const createdAt = new Date().toISOString();

    let writtenEvents: ConversationEvent[] = [];

    const result = await this.writeConversation({
      conversationId,
      access,
      source,
      activeExecution,
      fields: (current) => {
        if (skipIfTerminalExistsFor && hasTerminalEventFor(current, skipIfTerminalExistsFor)) {
          throw skipWrite(current);
        }
        const currentEvents = current.events ?? [];
        const nonRoundEvents = currentEvents.filter((event) => !event.id.startsWith(roundPrefix));
        const existingIds = new Set(nonRoundEvents.map((event) => event.id));
        // Round-derived events for this round were just wiped, so they always pass; additive ids
        // collide only when a caller re-inserts an existing uuid, which we drop.
        const eventsToWrite = keepStoredAgentMessages(
          currentEvents.filter((event) => event.id.startsWith(roundPrefix)),
          events.filter((event) => !existingIds.has(event.id))
        );
        writtenEvents = eventsToWrite;
        const firstRoundIndex = currentEvents.findIndex((event) =>
          event.id.startsWith(roundPrefix)
        );
        const insertAt = firstRoundIndex === -1 ? nonRoundEvents.length : firstRoundIndex;
        // The generated title goes last, as in `appendEvents`: it carries the write time, so its
        // position matches its `created_at` and a reconcile does not move it.
        const replaced = [
          ...nonRoundEvents.slice(0, insertAt),
          ...eventsToWrite,
          ...nonRoundEvents.slice(insertAt),
          ...this.generatedTitleEvents({
            current,
            title,
            events,
            skipIfTerminalExistsFor,
            createdAt,
          }),
        ];
        return {
          events: replaced,
          rounds: eventsToRounds(replaced),
          schema_version: CONVERSATION_SCHEMA_VERSION,
          ...(title !== undefined ? { title } : {}),
          ...(status ? { status } : {}),
          ...(state ? { state } : {}),
          ...(attachments
            ? {
                attachments: reconcileAttachments({
                  snapshot: attachments.snapshot,
                  stored: current.attachments ?? [],
                  produced: attachments.produced,
                  storedRounds: current.rounds,
                }),
              }
            : {}),
          ...(workspaceId && !current.workspace_id ? { workspace_id: workspaceId } : {}),
          read_by: [],
        };
      },
    });

    this.notifyAttachmentEvents(result.id, writtenEvents);
    return result;
  }

  async markRead(conversationId: string, read: boolean): Promise<Conversation> {
    return this.writeConversation({
      conversationId,
      access: 'converse',
      // Per-user state only: never reported to `ai.conversation.updated`.
      emit: false,
      fields: (current) =>
        updateReadBy({
          userId: this.getUser().id,
          readBy: current.read_by,
          read,
        }),
    });
  }

  async setPinned(conversationId: string, pinned: boolean): Promise<Conversation> {
    return this.writeConversation({
      conversationId,
      access: 'converse',
      // Per-user state only: never reported to `ai.conversation.updated`.
      emit: false,
      fields: (current) =>
        updatePinnedBy({
          userId: this.getUser().id,
          pinnedBy: current.pinned_by,
          pinned,
        }),
    });
  }

  async delete(conversationId: string): Promise<boolean> {
    return this.deleteWithCascade(conversationId, new Set<string>());
  }

  private async deleteWithCascade(conversationId: string, visited: Set<string>): Promise<boolean> {
    // Guard against cycles / self-referential loops
    if (visited.has(conversationId)) {
      return true;
    }
    visited.add(conversationId);

    const { document } = await this.getDocumentWithAccess({ conversationId, access: 'delete' });

    assertIsNotThread(fromEsWithoutRounds(document, this.getUser()));

    // Cascade — find children (persistent sub-agent conversations and threads), delete them
    // concurrently (best-effort per child; the `visited` guard is race-free
    // because its has/add pair runs synchronously with no `await` between).
    // A thread has no children and its access is its parent's, so it is deleted directly.
    const children = (await this.findChildConversations(conversationId)).filter(
      ({ id }) => id !== conversationId && !visited.has(id)
    );
    await Promise.all(
      children.map(async (child) => {
        const { id: childId } = child;

        try {
          if (isThread(child)) {
            return await this.deleteDocument(childId);
          }

          return await this.deleteWithCascade(childId, visited);
        } catch (err) {
          this.logger.warn(
            `Failed to cascade-delete child conversation ${childId} of ${conversationId}: ${
              (err as Error)?.message ?? String(err)
            }`
          );
        }
      })
    );

    return this.deleteDocument(conversationId);
  }

  private async deleteDocument(conversationId: string): Promise<boolean> {
    try {
      const { result } = await this.storage.getClient().delete({ id: conversationId });
      if (result === 'deleted') {
        await this.eventEmitter?.emitConversationDeleted({ conversationId, spaceId: this.space });
      }
      return result === 'deleted';
    } catch (err) {
      if (err?.statusCode === 404) {
        return true;
      }
      throw err;
    }
  }

  async updateAccessControl(
    conversationId: string,
    update: UpdateConversationAccessControlRequestBody,
    { source, activity }: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<ConversationAccessControl> {
    const envelope = this.activityEnvelope(activity);

    const conversation = await this.writeConversation({
      conversationId,
      access: 'updateAccessControl',
      source,
      fields: (current) => {
        assertIsNotThread(current);

        const previous = normalizeConversationAccessControl(current.access_control);
        const next = this.buildAccessControlUpdate({ current, update });
        return {
          access_control: next,
          ...withActivityEvents(current, accessControlChangeEvents({ previous, next }, envelope)),
        };
      },
    });

    return normalizeConversationAccessControl(conversation.access_control);
  }

  async addAccessControlEntries(
    conversationId: string,
    entries: ConversationAccessControlEntryInput[],
    {
      access = 'converse',
      source,
      activity,
    }: ConversationWriteOptions & { access?: ConversationAccess; activity?: ActivityContext }
  ): Promise<Conversation> {
    const envelope = this.activityEnvelope(activity);

    return this.writeConversation({
      conversationId,
      access,
      source,
      fields: (current) => {
        assertIsNotThread(current);

        // Public conversations use access_mode filtering; ACL entries are not valid on them.
        if (isPublicConversation(current.access_control)) {
          throw skipWrite(current);
        }

        const normalized = normalizeConversationAccessControl(current.access_control);
        const owner = current.user.id ? toConversationPrincipal(current.user.id) : undefined;
        // Key format matches validateAccessControlEntries: `${type}:${id}`.
        const existingKeys = new Set([
          ...normalized.entries.map((e) => `${e.type}:${e.id}`),
          // The owner is never stored as an entry; treat them as implicitly present.
          ...(owner ? [`${owner.type}:${owner.id}`] : []),
        ]);

        // Dedupe the request by key and drop entries that are already present.
        const seenKeys = new Set<string>();
        const newEntries = entries.filter((e) => {
          const key = `${e.type}:${e.id}`;
          if (existingKeys.has(key) || seenKeys.has(key)) return false;
          seenKeys.add(key);
          return true;
        });

        // If every requested principal is already a member (or the owner), skip the write.
        if (newEntries.length === 0) {
          throw skipWrite(current);
        }

        const addedAtById = new Map(
          normalized.entries.map((entry) => [`${entry.type}:${entry.id}`, entry.added_at])
        );

        const allEntries = [...normalized.entries, ...newEntries];

        const validatedEntries = validateAccessControlEntries({
          entries: allEntries,
          ownerId: current.user.id,
          addedAtById,
        });
        const next = { access_mode: normalized.access_mode, entries: validatedEntries };

        return {
          access_control: next,
          ...withActivityEvents(
            current,
            accessControlChangeEvents({ previous: normalized, next }, envelope)
          ),
        };
      },
    });
  }

  async removeAccessControlEntries(
    conversationId: string,
    principals: Array<Pick<ConversationAccessControlEntryInput, 'type' | 'id'>>,
    {
      access = 'converse',
      source,
      activity,
    }: ConversationWriteOptions & { access?: ConversationAccess; activity?: ActivityContext }
  ): Promise<Conversation> {
    const envelope = this.activityEnvelope(activity);

    return this.writeConversation({
      conversationId,
      access,
      source,
      fields: (current) => {
        assertIsNotThread(current);

        // Public conversations use access_mode filtering; ACL entries are not relevant.
        if (isPublicConversation(current.access_control)) {
          throw skipWrite(current);
        }

        const normalized = normalizeConversationAccessControl(current.access_control);
        const toRemove = new Set(principals.map((p) => `${p.type}:${p.id}`));
        const hasAny = normalized.entries.some((e) => toRemove.has(`${e.type}:${e.id}`));

        // If none of the requested principals are present as members, skip the write.
        if (!hasAny) {
          throw skipWrite(current);
        }

        const remaining = normalized.entries.filter((e) => !toRemove.has(`${e.type}:${e.id}`));

        const addedAtById = new Map(
          normalized.entries.map((entry) => [`${entry.type}:${entry.id}`, entry.added_at])
        );

        const validatedEntries = validateAccessControlEntries({
          entries: remaining,
          ownerId: current.user.id,
          addedAtById,
        });
        const next = { access_mode: normalized.access_mode, entries: validatedEntries };

        return {
          access_control: next,
          ...withActivityEvents(
            current,
            accessControlChangeEvents({ previous: normalized, next }, envelope)
          ),
        };
      },
    });
  }

  async applyTemplate(
    conversationId: string,
    templateId: string,
    { source, activity }: ConversationWriteOptions & { activity?: ActivityContext }
  ): Promise<Conversation> {
    const template = getTemplate(templateId);
    if (!template) {
      throw createBadRequestError(`Template not found: ${templateId}`);
    }

    validateTemplateDefaults(template);
    const newTemplateFieldNames = new Set(Object.keys(template.fields));
    const newTemplateMetadata = buildMetadataFromTemplate(template);
    const envelope = this.activityEnvelope(activity);

    const result = await this.writeConversation({
      conversationId,
      access: 'owner',
      source,
      fields: (current) => {
        assertIsNotThread(current);

        // Reject switching to a different template — one template per conversation.
        // Re-applying the same template is the explicit version-migration action.
        if (current.template_id && current.template_id !== templateId) {
          throw createBadRequestError(
            `Conversation already has template "${current.template_id}". ` +
              `Switching templates is not supported; re-apply the same template to migrate to a newer version.`
          );
        }

        // Version bump (or first apply): preserve existing values for fields still
        // declared in the new version, seed defaults for newly added fields, and drop
        // everything else (fields the new version removed).
        const storedMetadata = (current.metadata ?? {}) as Record<string, SerializedMetadataValue>;
        const preservedValues = Object.fromEntries(
          Object.entries(storedMetadata).filter(([key]) => newTemplateFieldNames.has(key))
        );
        const metadata = { ...newTemplateMetadata, ...preservedValues };
        const changedFields = diffMetadata(storedMetadata, metadata);
        const templateChanged =
          current.template_id !== templateId || current.template_version !== template.version;
        const activityEvents =
          changedFields.length > 0 || templateChanged
            ? [
                metadataUpdatedEvent(
                  {
                    changed_fields: changedFields,
                    template_id: templateId,
                    template_version: template.version,
                  },
                  envelope
                ),
              ]
            : [];
        return {
          metadata,
          template_id: templateId,
          template_version: template.version,
          ...withActivityEvents(current, activityEvents),
        };
      },
    });

    return result;
  }

  async patchMetadata(
    conversationId: string,
    updates: Record<string, unknown>,
    {
      access = 'converse',
      source,
      activity,
      refresh,
    }: ConversationWriteOptions & {
      access?: ConversationAccess;
      activity?: ActivityContext;
      refresh?: Refresh;
    }
  ): Promise<{ conversation: Conversation; changedFields: string[] }> {
    let changedFields: string[] = [];
    const envelope = this.activityEnvelope(activity);

    const result = await this.writeConversation({
      conversationId,
      access,
      source,
      refresh,
      fields: (current) => {
        assertIsNotThread(current);

        if (!current.template_id) {
          throw createBadRequestError(
            `Conversation "${conversationId}" has no template — apply a template before writing metadata`
          );
        }

        const template = getTemplate(current.template_id);
        if (!template) {
          throw createBadRequestError(
            `Template "${current.template_id}" referenced by this conversation was not found`
          );
        }

        // validateMetadataUpdate throws with accumulated per-field errors if any key is invalid.
        validateMetadataUpdate(template.id, template.fields, updates);

        const serialized = Object.fromEntries(
          Object.entries(updates).map(([k, v]) => {
            const def = template.fields[k];
            return [k, serializeMetadataValue(v as MetadataFieldValue, def.input_type)];
          })
        );

        const storedMetadata = (current.metadata ?? {}) as Record<string, SerializedMetadataValue>;

        // Track which fields actually changed to suppress no-op trigger events.
        const metadata = { ...storedMetadata, ...serialized };
        changedFields = diffMetadata(storedMetadata, metadata);

        return {
          metadata,
          ...withActivityEvents(
            current,
            metadataUpdatedEvents(
              { changed_fields: changedFields, ...storedTemplateRef(current) },
              envelope
            )
          ),
        };
      },
    });

    this.notifyMetadataPatched({
      conversationId: result.id,
      templateId: result.template_id,
      parentId: result.parent_conversation?.id,
      changedFields,
    });

    return { conversation: result, changedFields };
  }

  getUser(): CurrentUser {
    return this.user;
  }

  getAuthor(
    originAuthor?: ConversationRoundAuthor,
    decoration?: ConversationRoundAuthorDecoration
  ): ConversationRoundAuthor | undefined {
    if (originAuthor) {
      return originAuthor;
    }

    const { id, username, type } = this.getUser();
    if (id === undefined) {
      return undefined;
    }

    const fullName = type === 'service_account' ? decoration?.full_name : undefined;

    return {
      id,
      username,
      ...(type ? { type } : {}),
      ...(fullName ? { full_name: fullName } : {}),
    };
  }

  private async getDocument(conversationId: string): Promise<Document | undefined> {
    let response: GetResponse<ConversationProperties>;
    try {
      // Bypass the storage adapter (whose `get` still routes through `search`) and use the raw
      // ES `get` API — reads by id must be immediate, not subject to search-refresh latency.
      response = await this.esClient.get<ConversationProperties>({
        index: conversationIndexName,
        id: conversationId,
      });
    } catch (err) {
      if (err?.meta?.statusCode === 404 || err?.statusCode === 404) {
        return undefined;
      }
      throw err;
    }

    if (!response.found || !response._source) {
      return undefined;
    }

    // Mirror `createSpaceDslFilter`: any space-mismatched hit is treated as not-found so callers
    // cannot cross a space boundary via a known id.
    const docSpace = response._source.space;
    const spaceMatches = isDefaultSpace(this.space)
      ? docSpace === undefined || docSpace === this.space
      : docSpace === this.space;
    if (!spaceMatches) {
      return undefined;
    }

    if (!isConversationDocument(response as Partial<Document>)) {
      throw createInternalError(`Conversation ${conversationId} was read without version metadata`);
    }

    return response as Document;
  }

  async listThreads(parentConversationId: string): Promise<ListThreadsResponse> {
    const { document } = await this.getDocumentWithAccess({
      conversationId: parentConversationId,
      access: 'converse',
    });

    const user = this.getUser();
    const parent = fromEsWithoutRounds(document, user);
    assertIsNotThread(parent);

    const response = await this.searchThreads(parentConversationId);

    return {
      results: response.hits.hits.flatMap(({ _id: id, _source: source }) =>
        id && source ? [toThreadSummary({ id, source, user, parent })] : []
      ),
    };
  }

  /**
   * The newest threads of each parent conversation, newest first, and how many each has. Threads inherit
   * their parent conversation's access, so the ids must be of conversations the caller can already read:
   * the query carries no access filter.
   */
  private async searchThreadsOfParentConversations(
    parentConversations: ConversationWithoutRounds[]
  ): Promise<Map<string, ThreadListResult>> {
    const parentsById = new Map(
      parentConversations.map((conversation) => [conversation.id, conversation])
    );
    const parentConversationIds = Array.from(parentsById.keys());

    const response = await this.storage.getClient().search({
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [
            createSpaceDslFilter(this.space),
            ...buildThreadsOfParentConversationsFilter(parentConversationIds),
          ],
        },
      },
      aggs: {
        by_parent_conversation: {
          terms: { field: 'parent_conversation.id', size: parentConversationIds.length },
          aggs: {
            threads: {
              top_hits: {
                size: THREADS_PER_LIST_ROW_MAX,
                sort: [{ created_at: { order: 'desc' as const } }],
                _source: THREAD_SOURCE_FIELDS,
              },
            },
          },
        },
      },
    });

    const user = this.getUser();

    return new Map(
      (response.aggregations?.by_parent_conversation.buckets ?? []).flatMap((bucket) => {
        const parentId = String(bucket.key);
        const parent = parentsById.get(parentId);
        if (!parent) {
          return [];
        }

        return [
          [
            parentId,
            {
              results: bucket.threads.hits.hits.flatMap(({ _id: id, _source: source }) =>
                id && source ? [toThread({ id, source, user, parent })] : []
              ),
              total: bucket.doc_count,
            },
          ],
        ];
      })
    );
  }

  /**
   * Threads inherit their parent conversation's access, so the caller checks the parent before searching.
   * The total is counted up to `THREADS_PER_PARENT_MAX`; `size: 0` only counts.
   */
  private async searchThreads(parentConversationId: string, size = THREADS_PER_PARENT_MAX) {
    return this.storage.getClient().search({
      size,
      track_total_hits: THREADS_PER_PARENT_MAX,
      _source: THREAD_SUMMARY_SOURCE_FIELDS,
      query: {
        bool: {
          filter: [
            createSpaceDslFilter(this.space),
            ...buildThreadsOfParentConversationsFilter([parentConversationId]),
          ],
        },
      },
    });
  }

  private async findChildConversations(
    parentId: string
  ): Promise<Array<Pick<Conversation, 'id' | 'parent_conversation'>>> {
    // Paginate through all children
    const PAGE_SIZE = 500;
    const children: Array<Pick<Conversation, 'id' | 'parent_conversation'>> = [];
    let searchAfter: SortResults | undefined;

    while (true) {
      const response = await this.storage.getClient().search({
        size: PAGE_SIZE,
        track_total_hits: false,
        _source: ['parent_conversation.id', 'parent_conversation.relation'],
        // `_doc` sort is the cheapest ES sort — no scoring, no field access and stable for search_after paging.
        sort: ['_doc'],
        ...(searchAfter ? { search_after: searchAfter } : {}),
        query: {
          bool: {
            filter: [
              { term: { 'parent_conversation.id': parentId } },
              createSpaceDslFilter(this.space),
            ],
          },
        },
      });

      const hits = response.hits.hits;
      for (const hit of hits) {
        const { _id: id, _source: source } = hit;

        if (!id) {
          continue;
        }

        const parentConversation = source?.parent_conversation;

        children.push({
          id,
          ...(parentConversation
            ? {
                parent_conversation: {
                  id: parentConversation.id,
                  relation: parentConversation.relation as ConversationParentRelation,
                },
              }
            : {}),
        });
      }

      if (hits.length < PAGE_SIZE) break;
      searchAfter = hits[hits.length - 1].sort;
    }

    return children;
  }

  /**
   * Fetches a conversation and checks the requested access, masking every denial as not found.
   * A thread's access follows its parent, returned as `authorizingConversation`.
   */
  private async getDocumentWithAccess({
    conversationId,
    access,
  }: {
    conversationId: string;
    access: ConversationAccess;
  }): Promise<{
    document: Document;
    authorizingConversation: ConversationWithoutRounds;
  }> {
    const document = await this.getDocument(conversationId);

    if (!document) {
      throw createConversationNotFoundError({ conversationId });
    }

    const user = this.getUser();
    const conversation = fromEsWithoutRounds(document, user);

    const authorizingConversation = await this.getAuthorizingConversation(conversation);

    if (!authorizingConversation) {
      throw createConversationNotFoundError({ conversationId });
    }

    let allowed = false;

    switch (access) {
      case 'converse':
        allowed = hasConversationConverseAccess({ conversation: authorizingConversation, user });

        if (allowed) {
          try {
            await this.agentRegistry.get(conversation.agent_id, {
              access: 'use',
              ...(this.runAs !== undefined ? { runAs: this.runAs } : {}),
            });
          } catch (error) {
            if (
              !isAgentNotFoundError(error) &&
              !isAgentUnavailableError(error, conversation.agent_id)
            ) {
              throw error;
            }

            allowed = false;
          }
        }
        break;

      case 'owner':
        allowed = hasConversationOwnerAccess({ conversation: authorizingConversation, user });
        break;

      case 'feedback':
        allowed =
          hasConversationFeedbackAccess({ conversation, user }) &&
          hasConversationConverseAccess({ conversation: authorizingConversation, user });
        break;

      case 'rename':
        allowed = hasConversationRenameAccess({ conversation: authorizingConversation, user });
        break;

      case 'delete':
        allowed = hasConversationDeleteAccess({ conversation: authorizingConversation, user });
        break;

      case 'updateAccessControl':
        allowed = hasConversationUpdateAccessControlAccess({
          conversation: authorizingConversation,
          user,
        });
        break;
    }

    if (!allowed) {
      throw createConversationNotFoundError({ conversationId });
    }

    if (!isThread(conversation) || !document._source) {
      return { document, authorizingConversation };
    }

    // Threads have no access control of their own, so use the parent's.
    return {
      document: {
        ...document,
        _source: { ...document._source, access_control: authorizingConversation.access_control },
      },
      authorizingConversation,
    };
  }

  /** Returns the parent of a thread, or the conversation itself otherwise. */
  private async getAuthorizingConversation(
    conversation: ConversationWithoutRounds
  ): Promise<ConversationWithoutRounds | undefined> {
    if (!isThread(conversation)) {
      return conversation;
    }

    const parentConversation = await this.getDocument(conversation.parent_conversation.id);

    if (!parentConversation) {
      return undefined;
    }

    return fromEsWithoutRounds(parentConversation, this.getUser());
  }

  /** Writes that only change per-user fields (read, pinned, feedback) keep `updated_at`. */
  private resolveUpdateDate({
    current,
    changes,
  }: {
    current: NormalizedConversation;
    changes: Omit<ConversationUpdatableFields, 'id'>;
  }): Date {
    const perUserFields: ReadonlySet<string> = new Set<keyof ConversationUpdatableFields>([
      'read_by',
      'pinned_by',
      'feedback',
    ]);
    const changesContent = Object.keys(changes).some((key) => !perUserFields.has(key));
    return changesContent ? new Date() : new Date(current.updated_at);
  }

  /**
   * Read-modify-write against the stored conversation, retrying on conflict.
   * `fields` is replayed per attempt against the freshly read conversation, so it must be free of side effects.
   */
  private async writeConversation({
    conversationId,
    access,
    fields,
    maxRetries = 5,
    refresh,
    activeExecution,
    peekHeld,
    ...emission
  }: {
    conversationId: string;
    access: ConversationAccess;
    fields: (current: NormalizedConversation) => Omit<ConversationUpdatableFields, 'id'>;
    maxRetries?: number;
    refresh?: Refresh;
    activeExecution?: ActiveExecutionUpdate;
    peekHeld?: boolean;
  } & ConversationWriteEmission): Promise<Conversation> {
    const writer = this.createWriter({ access, maxRetries, refresh, activeExecution, peekHeld });
    // `mutate` may run more than once on OCC retry; the last run is the one that was written.
    // Typed through `as` so the assignment inside the closure does not narrow it to `undefined`.
    let before = undefined as NormalizedConversation | undefined;

    try {
      const { document } = await writer.readModifyWrite({
        id: conversationId,
        mutate: (current) => {
          before = current;
          const changes = fields(current);
          return updateConversation({
            conversation: current,
            update: {
              id: conversationId,
              ...changes,
              ...(activeExecution && applyActiveExecutionUpdate(current, activeExecution)),
            },
            updateDate: this.resolveUpdateDate({ current, changes }),
            space: this.space,
          });
        },
      });

      if (emission.emit !== false && before) {
        const previous = before;
        const { source } = emission;
        this.notifyConversationUpdated(conversationId, () =>
          describeConversationWrite({ before: previous, after: document, source })
        );
        this.notifyFieldChanges(conversationId, () =>
          describeConversationFieldsChanged({
            after: document,
            before: previous,
            resolveTemplate: getTemplate,
            source,
          })
        );
      }
      const user = this.getUser();
      const read = isReadByUser(document.read_by, user);
      const pinned = isPinnedByUser(document.pinned_by, user);

      return toConversationResponse({
        conversation: { ...document, read, pinned },
        resolveTemplate: getTemplate,
      });
    } catch (error) {
      if (isWriteSkipped(error)) {
        return toConversationResponse({
          conversation: error.current,
          resolveTemplate: getTemplate,
        });
      }
      if (error instanceof ConversationBusySignal) {
        const { activeExecutionId } = error;

        throw createConversationBusyError({ conversationId, activeExecutionId });
      }
      if (isBackgroundExecutionNotPending(error)) {
        throw createBackgroundExecutionAlreadyReportedError({
          conversationId,
          executionId: error.executionId,
        });
      }
      // retries are exhausted
      if (isElasticsearchWriteConflict(error)) {
        this.logger.warn(
          `Conflicting writes to conversation ${conversationId} could not be reconciled`
        );

        throw createConversationWriteConflictError({ conversationId });
      }

      throw error;
    }
  }

  private createWriter({
    access,
    maxRetries,
    refresh,
    activeExecution,
    peekHeld,
  }: {
    access: ConversationAccess;
    maxRetries: number;
    refresh?: Refresh;
    activeExecution?: ActiveExecutionUpdate;
    peekHeld?: boolean;
  }): OccWriter<NormalizedConversation> {
    return new OccWriter<NormalizedConversation>({
      get: async (id) => {
        const { document } = await this.getDocumentWithAccess({ conversationId: id, access });
        const execution = await readHeldExecution({
          document,
          update: activeExecution,
          executionClient: this.executionClient,
          peekHeld,
        });

        return {
          id,
          source: fromEs(document, this.getUser(), execution),
          occ: { seqNo: document._seq_no, primaryTerm: document._primary_term },
        };
      },
      index: async ({ id, document, ifSeqNo, ifPrimaryTerm }) => {
        const response = await this.storage.getClient().index({
          id,
          document: toEs(document, this.space),
          ...(ifSeqNo != null && ifPrimaryTerm != null
            ? { if_seq_no: ifSeqNo, if_primary_term: ifPrimaryTerm }
            : {}),
          ...(refresh !== undefined ? { refresh } : {}),
        });

        return { seqNo: response._seq_no!, primaryTerm: response._primary_term! };
      },
      logger: this.logger,
      maxRetries,
      retryDelayMs: 400,
    });
  }

  /**
   * Validates the request and builds the replacement access control, carrying `added_at` over
   * for members that are already listed so re-sharing does not reset when they were added.
   */
  private buildAccessControlUpdate({
    current,
    update,
  }: {
    current: Conversation;
    update: UpdateConversationAccessControlRequestBody;
  }): ConversationAccessControl {
    const { access_mode: accessMode, entries } = update;
    const ownerId = current.user.id;

    if (accessMode === ConversationAccessControlMode.Public && entries.length > 0) {
      throw createBadRequestError('ACL entries are not supported when access_mode is "public"');
    }

    const addedAtById = new Map(
      normalizeConversationAccessControl(current.access_control).entries.map((entry) => [
        `${entry.type}:${entry.id}`,
        entry.added_at,
      ])
    );

    return {
      access_mode: accessMode,
      entries: validateAccessControlEntries({ entries, ownerId, addedAtById }),
    };
  }

  /**
   * When a new conversation was created, its events, and the events written before them. A thread
   * is created now and ends its copied events with `thread_started` instead of starting with
   * `conversation_created`.
   */
  private creationTimeline(
    conversation: ConversationCreateRequest,
    {
      id,
      accessControl,
      templateId,
      activity,
    }: {
      id: string;
      accessControl: ConversationAccessControl | undefined;
      templateId: string | undefined;
      activity: ActivityContext | undefined;
    }
  ): {
    createdAt: string;
    events: ConversationEvent[] | undefined;
    leadingEvents: ConversationEvent[];
  } {
    const now = new Date().toISOString();

    if (isThread(conversation)) {
      const cutEventId = conversation.events?.at(-1)?.id;
      const threadStarted = threadStartedEvent(
        id,
        {
          created_at: now,
          actor: currentUserActor(this.getUser()),
        },
        cutEventId
      );

      return {
        createdAt: now,
        events: [...(conversation.events ?? []), threadStarted],
        leadingEvents: [],
      };
    }

    // The chat path stamps its first `user_message` before calling `create`, so the document and
    // its creation event take the earliest caller timestamp: the event stays first in any
    // `created_at`-ordered view and never predates the conversation itself.
    const eventTimestamps = (conversation.events ?? []).map((event) => event.created_at);
    const createdAt = [now, ...eventTimestamps].sort()[0];

    const initialAccessControl = normalizeConversationAccessControl(accessControl);
    // A sub-agent child is attributed to the parent execution that spawned it; otherwise to its
    // owner.
    const envelope = this.activityEnvelope(
      activity,
      createdAt,
      conversation.user ?? this.getUser()
    );

    const conversationCreated = conversationCreatedEvent(
      {
        agent_id: conversation.agent_id,
        access_mode: initialAccessControl.access_mode,
        ...(templateId ? { template_id: templateId } : {}),
        ...(conversation.parent_conversation
          ? { parent_conversation_id: conversation.parent_conversation.id }
          : {}),
      },
      envelope
    );

    // Log members added at creation as `participants_added`. `previous` uses the same access
    // mode so that no `visibility_updated` event is logged.
    const initialMembersAdded = accessControlChangeEvents(
      { previous: { ...initialAccessControl, entries: [] }, next: initialAccessControl },
      envelope
    );

    return {
      createdAt,
      events: conversation.events,
      leadingEvents: [conversationCreated, ...initialMembersAdded],
    };
  }
}

/**
 * Validates each requested entry and stamps `added_at`, carrying it over from `addedAtById`
 * for members already listed so re-sharing does not reset when they were added. An entry
 * naming the owner is dropped, since owner access is keyed off document ownership, not entries.
 */
export const validateAccessControlEntries = ({
  entries,
  ownerId,
  addedAtById,
}: {
  entries: UpdateConversationAccessControlRequestBody['entries'];
  ownerId: string | undefined;
  addedAtById: Map<string, string>;
}): ConversationAccessControlEntry[] => {
  if (entries.length > CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES) {
    throw createBadRequestError(
      `ACL entries exceed maximum of ${CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES}`
    );
  }

  const now = new Date().toISOString();
  const owner = ownerId ? toConversationPrincipal(ownerId) : undefined;
  const seen = new Set<string>();
  const normalizedEntries: ConversationAccessControlEntry[] = [];

  for (const entry of entries) {
    if (!entry || (entry.type !== 'user' && entry.type !== 'service_account')) {
      throw createBadRequestError('Each ACL entry requires a type of "user" or "service_account"');
    }

    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      throw createBadRequestError('Each ACL entry requires a non-empty id');
    }

    if (entry.id.length > CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH) {
      throw createBadRequestError(
        `ACL principal id exceeds maximum length of ${CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH}`
      );
    }

    if (!isConversationAccessControlRole(entry.role)) {
      throw createBadRequestError(`Unknown ACL role: ${String(entry.role)}`);
    }

    // Owner access is keyed off document ownership, so an owner entry would be inert.
    if (owner && entry.type === owner.type && entry.id === owner.id) {
      continue;
    }

    const key = `${entry.type}:${entry.id}`;

    if (seen.has(key)) {
      throw createBadRequestError(`Duplicate ACL entry for ${entry.type} "${entry.id}"`);
    }

    seen.add(key);

    normalizedEntries.push({
      type: entry.type,
      id: entry.id,
      role: entry.role,
      added_at: addedAtById.get(key) ?? now,
    });
  }

  return normalizedEntries;
};
