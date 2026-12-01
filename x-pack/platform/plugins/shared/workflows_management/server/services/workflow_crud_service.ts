/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { chunk } from 'lodash';
import { randomBytes, randomUUID } from 'node:crypto';

import pMap from 'p-map';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { buildEntityReadAccessQuery, isEntityAccessControlAdmin } from '@kbn/entity-access-control';
import { isNotFoundError, isResponseError } from '@kbn/es-errors';
import {
  DEFAULT_MAX_RETRIES,
  delayMs,
  isElasticsearchWriteConflict,
  isOccConflictError,
  OCC_CONFLICT_STATUS_CODE,
  OccWriter,
} from '@kbn/occ';
import {
  type CreateWorkflowCommand,
  type EsWorkflow,
  getPageTriggerId,
  getWorkflowAccessDecisions,
  isPageTrigger,
  NonTerminalExecutionStatuses,
  pickTemplateOriginFields,
  storedWorkflowAccessControlSchema,
  type TemplateOriginFields,
  toCustomTriggerSchemaConfigs,
  type UpdatedWorkflowResponseDto,
  type WorkflowDetailDto,
  type WorkflowYaml,
} from '@kbn/workflows';
import type { ManagedFilter } from '@kbn/workflows/server';
import {
  buildWorkflowFilters,
  computeScheduleFingerprint,
  GLOBAL_WORKFLOW_SPACE_ID,
} from '@kbn/workflows/server';
import type { WorkflowPartialDetailDto } from '@kbn/workflows/types/v1';

import { InvalidYamlSchemaError, WorkflowConflictError } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import type { WorkflowCrudDeps } from './types';
import {
  assertWorkflowOperation,
  getWorkflowDeleteOperation,
  WORKFLOW_READ_ACCESS_QUERY,
} from './workflow_access_control';
import type { WorkflowAccessAuditContext } from './workflow_access_control';
import { WorkflowAccessDeniedError } from './workflow_access_denied_error';
import type {
  IndexWorkflowDocumentOptions,
  ManagedWorkflowOrphan,
  ReadModifyWriteWorkflowDocumentParams,
  VersionedWorkflowDocument,
  WorkflowDocumentBulkWrite,
  WorkflowDocumentBulkWriteResult,
  WorkflowDocumentGetOptions,
  WriteWorkflowDocumentWithOccParams,
} from './workflow_occ_types';
import {
  ensureManagedOrphanDisablePreservesBinding,
  ensureManagedOrphanUnchanged,
  ensureManagedWorkflowUpgradePreservesBinding,
  ensureWorkflowServiceAccountMutationAuthorized,
  withWorkflowBindingChange,
} from './workflow_service_account_binding';
import {
  WORKFLOW_CHANGE_HISTORY_OBJECT_TYPE,
  WorkflowChangeHistoryAction,
  type WorkflowChangeHistoryActionType,
} from '../../common/lib/workflow_change_history/constants';
import type {
  RestoreWorkflowVersionResponseDto,
  WorkflowRestoreMetadata,
} from '../../common/lib/workflow_change_history/types';
import { getCalledWorkflowIds } from '../../common/lib/workflow_dependents/find_call_sites';
import { getWorkflowZodSchema } from '../../common/schema';
import {
  fetchOccHitsByIds,
  type OccWorkflowHit,
  type WorkflowStorageClient,
} from '../api/lib/bulk_occ_index';
import { extractBulkItemError } from '../api/lib/bulk_response_helpers';
import { cleanupDeletedWorkflows, deleteWorkflows } from '../api/lib/workflow_deletion';
import { disableAllWorkflows, mutateWorkflowToDisabled } from '../api/lib/workflow_disable_all';
import {
  transformStorageDocumentToWorkflowDto,
  transformStoragePartialToWorkflowDto,
} from '../api/lib/workflow_dto_transform';
import {
  applyFieldUpdates,
  applyYamlUpdate,
  getTriggerTypesFromDefinition,
  keepEnabledUnlessDeclared,
  prepareWorkflowDocumentFromYaml,
} from '../api/lib/workflow_prepare';
import type { DeleteWorkflowsResponse } from '../api/workflows_management_api';
import type { BulkFailureEntry, BulkWorkflowEntry } from '../lib/bulk_id_helpers';
import {
  deduplicateUserIds,
  partitionByIdSource,
  removeConflictingIds,
} from '../lib/bulk_id_helpers';
import { getAuthenticatedUser } from '../lib/get_user';
import { assertWorkflowChangeHistoryEnabled } from '../lib/get_workflow_change_history';
import { logWorkflowChanges } from '../lib/log_workflow_changes';
import { hasScheduledTriggers } from '../lib/schedule_utils';
import {
  SHARD_UNAVAILABLE_ERROR_TYPES,
  UNAVAILABLE_ITEM_STATUS_CODES,
  WorkflowIndexUnavailableError,
} from '../lib/transient_es_errors';
import { WorkflowHistoryEventNotFoundError } from '../lib/workflow_history_event_not_found_error';
import { resolveUniqueWorkflowIds, validateWorkflowId } from '../lib/workflow_id_resolver';
import { applyWorkflowVersion } from '../lib/workflow_version';
import { workflowIndexName } from '../storage/workflow_storage';
import type { WorkflowProperties } from '../storage/workflow_storage';
import { scheduleWorkflowTriggers } from '../task_defs/schedule_workflow_triggers';
import { syncSchedulerAfterSave } from '../task_defs/sync_scheduler_after_save';
import { unscheduleWorkflowTasks } from '../task_defs/unschedule_workflow_tasks';

interface DeleteWorkflowsOptions {
  force?: boolean;
  acknowledgeAclLoss?: boolean;
}

interface WorkflowDeletionOptions extends DeleteWorkflowsOptions {
  purgeExecutions?: boolean;
  profileId?: string;
  request?: KibanaRequest;
  isAdmin?: boolean;
}

// How many times to re-resolve a server-generated ID after losing a TOCTOU race
// against `op_type: 'create'`. The id resolver itself walks up to MAX_COLLISION_RETRIES
// candidates per call, so the practical ceiling is far higher than this number;
// this only bounds repeated round-trips when many concurrent writers share a base ID.
const MAX_IDS_PER_SEARCH = 10_000;
const INDEX_CALLED_WORKFLOW_IDS_BATCH_SIZE = 500;
const TOCTOU_MAX_RETRIES = 5;

// `OccWriter.readModifyWrite` always indexes what `mutate` returns; throwing this skips the write.
const NOTHING_TO_DISABLE = new Error('The workflow has nothing to switch off.');

const extractRestoreSnapshotYaml = (
  snapshot: Record<string, unknown> | undefined
): string | null => {
  const yaml = snapshot?.yaml;
  if (typeof yaml !== 'string') {
    return null;
  }
  const trimmed = yaml.trim();
  return trimmed.length > 0 ? yaml : null;
};

export type {
  ReadModifyWriteWorkflowDocumentParams,
  VersionedWorkflowDocument,
  WriteWorkflowDocumentWithOccParams,
} from './workflow_occ_types';

/**
 * Waits between reads while the shard is unavailable, such as right after another Kibana node or
 * plugin created the workflow index: about 3 seconds in all.
 */
const SHARD_UNAVAILABLE_READ_RETRY_DELAYS_MS = [100, 200, 400, 800, 1600] as const;
const TOO_MANY_REQUESTS_STATUS_CODE = 429;

const toBulkItemError = (error: estypes.ErrorCause, status: number): Error => {
  const message = extractBulkItemError(error);
  return SHARD_UNAVAILABLE_ERROR_TYPES.has(error.type) || UNAVAILABLE_ITEM_STATUS_CODES.has(status)
    ? new WorkflowIndexUnavailableError(message)
    : new Error(message);
};

interface ApplyWorkflowUpdateResult {
  response: UpdatedWorkflowResponseDto;
  finalData: WorkflowProperties;
}

const SCHEDULE_FAILURE_ERROR = 'Workflow saved, but its schedule could not be refreshed.';

export interface BulkCreateWorkflowsResult {
  created: WorkflowDetailDto[];
  failed: BulkFailureEntry[];
  scheduleFailures?: BulkFailureEntry[];
}

export interface CreateWorkflowOptions {
  /** Names the document when the YAML cannot carry a `name` key. */
  nameFallback?: string;
  /** Workflow Template library template the workflow is created from. */
  templateOrigin?: TemplateOriginFields;
  /** Called with the workflow id when it was saved but its schedule could not be created. */
  onScheduleFailure?: (workflowId: string) => void;
}

type SuccessfullyWrittenBulkEntry = BulkWorkflowEntry & {
  workflowData: WorkflowProperties;
};

const hasPageTrigger = (definition: WorkflowYaml | null | undefined): boolean =>
  Boolean(definition?.triggers.some(isPageTrigger));

const getPageIds = (definition: WorkflowYaml | null | undefined): Set<string> =>
  new Set(definition?.triggers.filter(isPageTrigger).map(getPageTriggerId));

export class WorkflowCrudService {
  constructor(private readonly deps: WorkflowCrudDeps) {}

  async logWorkflowChangesAfterWrite(params: {
    workflows: Array<{ id: string; document: WorkflowProperties }>;
    action?: WorkflowChangeHistoryActionType;
    getAction?: (id: string) => WorkflowChangeHistoryActionType;
    spaceId: string;
    timestamp: string | Date;
    request?: KibanaRequest;
    correlationId?: string;
    restoreMetadata?: WorkflowRestoreMetadata;
  }): Promise<void> {
    const changeHistoryService = this.deps.changeHistoryService;
    const scopedChangeHistory = params.request
      ? changeHistoryService.asScoped(params.request)
      : changeHistoryService.asSystemUser();

    await logWorkflowChanges({
      workflows: params.workflows,
      changeHistoryService,
      scopedChangeHistory,
      action: params.action,
      getAction: params.getAction,
      spaceId: params.spaceId,
      timestamp: params.timestamp,
      correlationId: params.correlationId,
      restoreMetadata: params.restoreMetadata,
      logger: this.deps.logger,
    });
  }

  async getWorkflowDocumentSource(
    id: string,
    spaceId: string,
    options?: { includeDeleted?: boolean; includeGlobal?: boolean }
  ): Promise<WorkflowProperties | null> {
    const versioned = await this.getWorkflowDocumentWithVersion(id, spaceId, options);
    return versioned?.source ?? null;
  }

  async getWorkflowDocumentWithVersion(
    id: string,
    spaceId: string,
    options?: { includeDeleted?: boolean; includeGlobal?: boolean }
  ): Promise<VersionedWorkflowDocument | null> {
    const { must, must_not } = buildWorkflowFilters({
      ids: [id],
      space: { id: spaceId, includeGlobal: options?.includeGlobal },
      deleted: options?.includeDeleted ? 'all' : 'not_deleted',
    });
    const searchResponse = await this.deps.workflowStorage.getClient().search({
      query: { bool: { must, must_not } },
      seq_no_primary_term: true,
      size: 1,
      track_total_hits: false,
      allow_partial_search_results: false,
    });
    // An incomplete search with no hit would otherwise read as a missing workflow.
    if (searchResponse.timed_out) {
      throw new Error(`Could not read workflow ${id} from an incomplete search.`);
    }

    const hit = searchResponse.hits.hits[0];
    if (!hit?._source || hit._seq_no == null || hit._primary_term == null) {
      return null;
    }

    return {
      source: hit._source as WorkflowProperties,
      seqNo: hit._seq_no,
      primaryTerm: hit._primary_term,
    };
  }

  /**
   * Reads workflow documents by id with one real-time multi-get, across all spaces and including
   * deleted ones. Being real-time, it sees a write another Kibana node made before it is refreshed,
   * which is what a writer needs after losing that write with a 409. Retries while the index's
   * shard is not ready yet, and throws on any other failed read.
   */
  async getWorkflowDocumentsWithVersionByIds(
    ids: readonly string[]
  ): Promise<Map<string, VersionedWorkflowDocument>> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return new Map();
    }

    for (let attempt = 0; ; attempt++) {
      const { documents, unavailable } = await this.readWorkflowDocumentsWithVersion(uniqueIds);
      if (!unavailable) {
        return documents;
      }
      const message = `Could not read workflow ${unavailable.id}: ${unavailable.reason}`;
      if (attempt >= SHARD_UNAVAILABLE_READ_RETRY_DELAYS_MS.length) {
        throw new WorkflowIndexUnavailableError(message);
      }
      const retryDelayMs = SHARD_UNAVAILABLE_READ_RETRY_DELAYS_MS[attempt];
      this.deps.logger.debug(`${message}. Retrying in ${retryDelayMs} ms.`);
      await delayMs(retryDelayMs);
    }
  }

  /**
   * One real-time multi-get. Documents on a shard that is not ready yet are returned in
   * `unavailable` (the first one) instead of thrown, so the caller can retry.
   */
  private async readWorkflowDocumentsWithVersion(ids: string[]): Promise<{
    documents: Map<string, VersionedWorkflowDocument>;
    unavailable?: { id: string; reason: string };
  }> {
    const documents = new Map<string, VersionedWorkflowDocument>();
    let unavailable: { id: string; reason: string } | undefined;

    let response;
    try {
      response = await this.deps
        .getCoreStart()
        .elasticsearch.client.asInternalUser.mget<WorkflowProperties>({
          index: workflowIndexName,
          ids,
          // Already the default; kept explicit because the 409 re-read relies on it.
          realtime: true,
        });
    } catch (error) {
      // No workflow has been written yet, so the index does not exist.
      if (isNotFoundError(error)) {
        return { documents };
      }
      throw error;
    }

    for (const doc of response.docs) {
      if ('error' in doc) {
        const { type } = doc.error;
        if (SHARD_UNAVAILABLE_ERROR_TYPES.has(type)) {
          unavailable ??= { id: doc._id, reason: extractBulkItemError(doc.error) };
        } else if (type !== 'index_not_found_exception') {
          // Elasticsearch answers 200 with index_not_found_exception on every document when the
          // index does not exist yet, the state of a fresh deployment before its first write. Any
          // other failed read would otherwise look like a missing workflow.
          throw new Error(`Could not read workflow ${doc._id}: ${extractBulkItemError(doc.error)}`);
        }
      } else if (doc.found) {
        if (!doc._source || doc._seq_no == null || doc._primary_term == null) {
          throw new Error(`Missing workflow revision or source for ${doc._id}.`);
        }
        documents.set(doc._id, {
          source: doc._source,
          seqNo: doc._seq_no,
          primaryTerm: doc._primary_term,
        });
      }
    }
    return { documents, unavailable };
  }

  /**
   * Stores which workflows each of `ids` runs, for documents saved before saving stored it. A
   * document saved meanwhile is left as it is, since the save stored it.
   */
  async indexCalledWorkflowIds(ids: string[]): Promise<void> {
    for (const idsChunk of chunk(ids, INDEX_CALLED_WORKFLOW_IDS_BATCH_SIZE)) {
      const { documents } = await this.readWorkflowDocumentsWithVersion(idsChunk);
      const writes: WorkflowDocumentBulkWrite[] = [];
      for (const [id, previous] of documents) {
        const { source } = previous;
        // Bound workflows can't be written in bulk (see bulkWriteWorkflowDocuments).
        if (source.calledWorkflowIdsIndexed !== true && !source.definition?.settings?.run_as) {
          writes.push({
            id,
            previous,
            document: {
              ...source,
              calledWorkflowIds: getCalledWorkflowIds(source.definition),
              calledWorkflowIdsIndexed: true,
            },
          });
        }
      }
      if (writes.length > 0) {
        await this.bulkWriteWorkflowDocuments(writes);
      }
    }
  }

  /**
   * Writes workflow documents in one `_bulk` request with `refresh: true`: `create` for new
   * documents and `index` guarded by the previous seq_no/primary_term for updates. Documents that
   * carry or replace a service-account binding are refused, because changing a binding needs a
   * user request (see {@link indexWorkflowDocument}).
   */
  async bulkWriteWorkflowDocuments(
    writes: readonly WorkflowDocumentBulkWrite[]
  ): Promise<WorkflowDocumentBulkWriteResult[]> {
    const results: WorkflowDocumentBulkWriteResult[] = [];
    const operations: Parameters<WorkflowStorageClient['bulk']>[0]['operations'] = [];
    const operationWriteIndexes: number[] = [];

    for (const [writeIndex, { id, document, previous }] of writes.entries()) {
      // Backstop for any caller. ManagedWorkflowsService is the main guard: it refuses bound
      // workflows before writing.
      if (document.definition?.settings?.run_as || previous?.source.definition?.settings?.run_as) {
        results[writeIndex] = {
          status: 'failed',
          error: new Error(
            `Workflow ${id} is bound to a service account and cannot be written in bulk.`
          ),
        };
      } else {
        operationWriteIndexes.push(writeIndex);
        operations.push(
          previous
            ? {
                index: {
                  _id: id,
                  document,
                  if_seq_no: previous.seqNo,
                  if_primary_term: previous.primaryTerm,
                },
              }
            : { create: { _id: id, document } }
        );
      }
    }

    if (operations.length === 0) {
      return results;
    }

    let items;
    try {
      ({ items } = await this.deps.workflowStorage.getClient().bulk({
        operations,
        refresh: true,
      }));
    } catch (error) {
      // Elasticsearch rejected the whole request before writing any of it.
      if (isResponseError(error) && error.statusCode === TOO_MANY_REQUESTS_STATUS_CODE) {
        for (const writeIndex of operationWriteIndexes) {
          results[writeIndex] = { status: 'rejected', error };
        }
        return results;
      }
      throw error;
    }

    for (const [operationIndex, writeIndex] of operationWriteIndexes.entries()) {
      const item = items[operationIndex];
      const operation = item?.index ?? item?.create;
      if (!operation) {
        results[writeIndex] = {
          status: 'failed',
          error: new Error(`Missing bulk response item for workflow ${writes[writeIndex].id}.`),
        };
      } else if (!operation.error) {
        results[writeIndex] = { status: 'written' };
      } else if (operation.status === OCC_CONFLICT_STATUS_CODE) {
        results[writeIndex] = { status: 'conflict' };
      } else if (operation.status === TOO_MANY_REQUESTS_STATUS_CODE) {
        // A full write queue rejects items inside a successful response.
        results[writeIndex] = {
          status: 'rejected',
          error: new Error(extractBulkItemError(operation.error)),
        };
      } else {
        results[writeIndex] = {
          status: 'failed',
          error: toBulkItemError(operation.error, operation.status),
        };
      }
    }
    return results;
  }

  private async getWorkflowRevision(
    id: string,
    spaceId: string
  ): Promise<
    (Pick<VersionedWorkflowDocument, 'seqNo' | 'primaryTerm'> & { accountId?: string }) | null
  > {
    try {
      // A real-time GET observes writes that are not yet visible to search.
      const response = await this.deps
        .getCoreStart()
        .elasticsearch.client.asInternalUser.get<WorkflowProperties>({
          index: workflowIndexName,
          id,
          _source_includes: ['definition.settings.run_as', 'deleted_at', 'spaceId'],
          realtime: true,
        });
      if (!response.found) return null;
      if (response._seq_no == null || response._primary_term == null || !response._source) {
        throw new Error(`Missing workflow revision or source for ${id}.`);
      }
      if (response._source.spaceId !== spaceId) return null;
      return {
        seqNo: response._seq_no,
        primaryTerm: response._primary_term,
        accountId: response._source?.deleted_at
          ? undefined
          : response._source?.definition?.settings?.run_as,
      };
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }

  async indexWorkflowDocument(
    id: string,
    document: WorkflowProperties,
    options?: IndexWorkflowDocumentOptions
  ): Promise<{ seqNo: number; primaryTerm: number }> {
    const bindings = this.deps.getServiceAccountBindings?.();
    const accountId = document.definition?.settings?.run_as;
    const previous =
      options?.previousDocument ??
      ((bindings || this.deps.pagesSystemClient) && !options?.create
        ? await this.getWorkflowDocumentSource(id, document.spaceId, {
            includeDeleted: true,
            includeGlobal: true,
          })
        : null);
    const write = async () => {
      await this.updatePagesBeforeWrite(id, previous, document, options?.request);
      const response = await this.deps.workflowStorage.getClient().index({
        id,
        document,
        ...(options?.create ? { op_type: 'create' as const } : {}),
        ...(options?.ifSeqNo != null && options?.ifPrimaryTerm != null
          ? { if_seq_no: options.ifSeqNo, if_primary_term: options.ifPrimaryTerm }
          : {}),
        refresh: true,
      });

      if (response._seq_no == null || response._primary_term == null) {
        throw new Error(
          `Elasticsearch index response missing seq_no/primary_term for workflow ${id}`
        );
      }

      return { seqNo: response._seq_no, primaryTerm: response._primary_term };
    };
    if (options?.managedOrphanDisable) {
      ensureManagedOrphanDisablePreservesBinding({ document, previous, options });
      return write();
    }
    if (options?.managedWorkflowUpgrade) {
      if (!bindings) throw new Error('Service account bindings are unavailable.');
      await ensureManagedWorkflowUpgradePreservesBinding({
        bindings,
        workflowId: id,
        document,
        previous,
        options,
      });
      return write();
    }
    if (!accountId && !previous?.definition?.settings?.run_as) return write();
    if (!bindings) throw new Error('Service account bindings are unavailable.');
    return withWorkflowBindingChange({
      getSpaceId: this.deps.getSpaceId,
      bindings,
      core: this.deps.getCoreStart(),
      logger: this.deps.logger,
      workflowId: id,
      spaceId: document.spaceId,
      request: options?.request,
      previousAccountId: previous?.definition?.settings?.run_as,
      accountId,
      getWorkflowRevision: () => this.getWorkflowRevision(id, document.spaceId),
      write,
    });
  }

  private getIndexOccWriter(options?: IndexWorkflowDocumentOptions): OccWriter<WorkflowProperties> {
    return new OccWriter<WorkflowProperties>({
      index: async ({ id, document, create, ifSeqNo, ifPrimaryTerm }) =>
        this.indexWorkflowDocument(id, document, { ...options, create, ifSeqNo, ifPrimaryTerm }),
      logger: this.deps.logger,
    });
  }

  private getReadModifyWriteOccWriter(
    spaceId: string,
    maxRetries?: number,
    getOptions?: WorkflowDocumentGetOptions,
    request?: KibanaRequest,
    managedOrphanDisable?: ManagedWorkflowOrphan
  ): OccWriter<WorkflowProperties> {
    const resolvedMaxRetries = maxRetries ?? DEFAULT_MAX_RETRIES;
    let previousDocument: WorkflowProperties | undefined;
    return new OccWriter<WorkflowProperties>({
      get: async (id) => {
        const document = await this.getWorkflowDocumentWithVersion(id, spaceId, getOptions);
        if (!document) {
          return null;
        }
        previousDocument = document.source;
        return {
          id,
          source: document.source,
          occ: { seqNo: document.seqNo, primaryTerm: document.primaryTerm },
        };
      },
      index: async ({ id, document, create, ifSeqNo, ifPrimaryTerm }) =>
        this.indexWorkflowDocument(id, document, {
          create,
          ifSeqNo,
          ifPrimaryTerm,
          request,
          previousDocument,
          managedOrphanDisable,
        }),
      logger: this.deps.logger,
      maxRetries: resolvedMaxRetries,
    });
  }

  private isWorkflowDocumentNotFoundError(error: unknown, id: string): boolean {
    return error instanceof Error && error.message === `Document with id "${id}" not found`;
  }

  private async runOccWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isOccConflictError(error)) {
        throw new WorkflowConflictError(
          `Workflow with id '${id}' was updated concurrently. Please retry.`,
          id
        );
      }
      if (this.isWorkflowDocumentNotFoundError(error, id)) {
        throw new Error(`Workflow with id ${id} not found`);
      }
      throw error;
    }
  }

  async createWorkflowDocument(
    id: string,
    spaceId: string,
    document: WorkflowProperties,
    request?: KibanaRequest
  ): Promise<WorkflowProperties> {
    return this.runOccWrite(id, async () => {
      const { document: created } = await this.getIndexOccWriter({ request }).create({
        id,
        document,
      });
      return created;
    });
  }

  async writeWorkflowDocumentWithOcc(
    id: string,
    spaceId: string,
    params: WriteWorkflowDocumentWithOccParams
  ): Promise<WorkflowProperties> {
    return this.runOccWrite(id, async () => {
      const { document } = await this.getIndexOccWriter(params).write({
        id,
        document: params.document,
        ifSeqNo: params.ifSeqNo,
        ifPrimaryTerm: params.ifPrimaryTerm,
      });
      return document;
    });
  }

  async readModifyWriteWorkflowDocument(
    id: string,
    spaceId: string,
    params: ReadModifyWriteWorkflowDocumentParams
  ): Promise<WorkflowProperties> {
    return this.runOccWrite(id, async () => {
      const writer = this.getReadModifyWriteOccWriter(
        spaceId,
        params.maxRetries,
        params.getOptions,
        params.request
      );
      const { document } = await writer.readModifyWrite({
        id,
        mutate: (existing) => applyWorkflowVersion(params.mutate(existing), existing),
      });
      return document;
    });
  }

  async prepareWorkflowDocumentForStorage(params: {
    actor: string;
    id?: string;
    lightweightValidation?: boolean;
    now: Date;
    spaceId: string;
    request?: KibanaRequest;
    yaml: string;
    isManaged: boolean;
  }): Promise<{ id: string; workflowData: WorkflowProperties; definition?: WorkflowYaml }> {
    const allTriggerDefinitions = this.deps.workflowsExtensions?.getAllTriggerDefinitions() ?? [];
    const registeredTriggers = toCustomTriggerSchemaConfigs(allTriggerDefinitions);
    let zodSchema: z.ZodType;
    if (params.lightweightValidation) {
      zodSchema = getWorkflowZodSchema({}, registeredTriggers, { lightweight: true });
    } else if (params.request) {
      zodSchema = await this.deps.validationService.getWorkflowZodSchema(
        { loose: false },
        params.spaceId,
        params.request
      );
    } else {
      zodSchema = getWorkflowZodSchema({}, registeredTriggers);
    }
    const triggerDefinitions = params.lightweightValidation ? undefined : allTriggerDefinitions;

    const prepared = await prepareWorkflowDocumentFromYaml({
      id: params.id,
      yaml: params.yaml,
      zodSchema,
      authenticatedUser: params.actor,
      now: params.now,
      spaceId: params.spaceId,
      triggerDefinitions,
      logger: this.deps.logger,
      isManaged: params.isManaged,
    });
    const profileId = params.request
      ? ((await this.deps
          .getCoreStart()
          .userProfile.getCurrentProfileId({ request: params.request })) ?? undefined)
      : undefined;
    if (profileId) {
      prepared.workflowData.owner_id = profileId;
      prepared.workflowData.access_control = { access_mode: 'public', entries: [] };
    }
    return prepared;
  }

  async getManagedWorkflowDocuments(
    spaceId: string,
    options?: { includeDeleted?: boolean }
  ): Promise<Array<{ id: string; source: WorkflowProperties }>> {
    const { must, must_not } = buildWorkflowFilters({
      space: { id: spaceId },
      deleted: options?.includeDeleted ? 'all' : 'not_deleted',
      managed: 'managed',
    });

    const response = await this.deps.workflowStorage.getClient().search({
      query: { bool: { must, must_not } },
      size: 1000,
      track_total_hits: false,
    });

    return response.hits.hits
      .filter((hit): hit is typeof hit & { _id: string; _source: WorkflowProperties } =>
        Boolean(hit._id && hit._source)
      )
      .map((hit) => ({
        id: hit._id,
        source: hit._source,
      }));
  }

  async getManagedWorkflowDocumentsAllSpaces(options?: {
    includeDeleted?: boolean;
    pluginId?: string;
  }): Promise<Array<{ id: string; source: WorkflowProperties }>> {
    const { must, must_not } = buildWorkflowFilters({
      deleted: options?.includeDeleted ? 'all' : 'not_deleted',
      managed: 'managed',
    });
    if (options?.pluginId) {
      must.push({ term: { managedBy: options.pluginId } });
    }

    const response = await this.deps.workflowStorage.getClient().search({
      query: { bool: { must, must_not } },
      size: 1000,
      track_total_hits: false,
    });

    return response.hits.hits
      .filter((hit): hit is typeof hit & { _id: string; _source: WorkflowProperties } =>
        Boolean(hit._id && hit._source)
      )
      .map((hit) => ({
        id: hit._id,
        source: hit._source,
      }));
  }

  async getWorkflow(
    id: string,
    spaceId: string,
    options?: { includeDeleted?: boolean }
  ): Promise<WorkflowDetailDto | null> {
    try {
      const source = await this.getWorkflowDocumentSource(id, spaceId, {
        includeDeleted: options?.includeDeleted ?? false,
        includeGlobal: true,
      });
      if (!source) {
        return null;
      }
      return transformStorageDocumentToWorkflowDto(id, source);
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async getWorkflowsByIds(
    ids: string[],
    spaceId: string,
    options?: { includeDeleted?: boolean; includeGlobal?: boolean }
  ): Promise<WorkflowDetailDto[]> {
    if (ids.length === 0) {
      return [];
    }

    const { must, must_not } = buildWorkflowFilters({
      ids,
      space: { id: spaceId, includeGlobal: options?.includeGlobal ?? true },
      deleted: options?.includeDeleted ? 'all' : 'not_deleted',
    });

    const response = await this.deps.workflowStorage.getClient().search({
      query: { bool: { must, must_not } },
      size: ids.length,
      track_total_hits: false,
      allow_partial_search_results: false,
    });
    if (response.timed_out || response._shards.failed > 0) {
      throw new Error('Could not determine workflow access from an incomplete search.');
    }

    return response.hits.hits.map((hit) =>
      transformStorageDocumentToWorkflowDto(hit._id, hit._source)
    );
  }

  async getWorkflowsSourceByIds(
    ids: string[],
    spaceId: string,
    source?: string[],
    options?: {
      includeDeleted?: boolean;
      includeGlobal?: boolean;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      managedFilter?: ManagedFilter;
      /** False to fail rather than miss the workflows on unavailable shards. */
      allowPartialResults?: boolean;
    }
  ): Promise<WorkflowPartialDetailDto[]> {
    const workflows: WorkflowPartialDetailDto[] = [];
    // A search returns at most `index.max_result_window` (10,000 by default) hits.
    for (const idsChunk of chunk(ids, MAX_IDS_PER_SEARCH)) {
      const { must, must_not } = buildWorkflowFilters({
        ids: idsChunk,
        space: { id: spaceId, includeGlobal: options?.includeGlobal ?? true },
        deleted: options?.includeDeleted ? 'all' : 'not_deleted',
        managed: options?.managedFilter,
      });

      const response = await this.deps.workflowStorage.getClient().search({
        query: { bool: { must, must_not, filter: options?.accessControlFilter } },
        _source: source ? [...new Set([...source, 'access_control'])] : true,
        size: idsChunk.length,
        track_total_hits: false,
        ...(options?.allowPartialResults === false ? { allow_partial_search_results: false } : {}),
      });

      for (const hit of response.hits.hits) {
        storedWorkflowAccessControlSchema.parse(hit._source?.access_control);
        workflows.push(transformStoragePartialToWorkflowDto(hit._id, hit._source));
      }
    }
    return workflows;
  }

  async createWorkflow(
    workflow: CreateWorkflowCommand,
    spaceId: string,
    request: KibanaRequest,
    options?: CreateWorkflowOptions
  ): Promise<WorkflowDetailDto> {
    if (workflow.id) {
      validateWorkflowId(workflow.id);
    }

    const zodSchema = await this.deps.validationService.getWorkflowZodSchema(
      { loose: false },
      spaceId,
      request
    );
    const authenticatedUser = getAuthenticatedUser(request, this.deps.getSecurity());
    const now = new Date();
    const triggerDefinitions = this.deps.workflowsExtensions?.getAllTriggerDefinitions() ?? [];

    const {
      id: baseId,
      workflowData,
      definition,
    } = await prepareWorkflowDocumentFromYaml({
      id: workflow.id,
      yaml: workflow.yaml,
      zodSchema,
      authenticatedUser,
      now,
      spaceId,
      triggerDefinitions,
      nameFallback: options?.nameFallback,
      logger: this.deps.logger,
      // Only the managed workflows service creates managed workflows, through prepareWorkflowDocumentForStorage.
      isManaged: false,
    });
    Object.assign(workflowData, pickTemplateOriginFields(options?.templateOrigin));

    const profileId =
      (await this.deps.getCoreStart().userProfile.getCurrentProfileId({ request })) ?? undefined;
    if (profileId) {
      workflowData.owner_id = profileId;
      workflowData.access_control = { access_mode: 'public', entries: [] };
    }

    let id = baseId;
    if (workflow.id) {
      // Globally unique check: a workflow ID taken in any space — including
      // soft-deleted tombstones — blocks reuse. See checkExistingIds for the
      // full rationale; the short version is that the ES `_id` is unique per
      // index regardless of `spaceId` or `deleted_at`, so anything narrower
      // here would lie about availability and the write below could silently
      // overwrite or resurrect another document.
      const existingIds = await this.checkExistingIds([workflow.id]);
      if (existingIds.has(workflow.id)) {
        throw new WorkflowConflictError(
          `Workflow with id '${workflow.id}' already exists`,
          workflow.id
        );
      }
    } else {
      [id] = await resolveUniqueWorkflowIds([baseId], new Set(), (candidateIds) =>
        this.checkExistingIds(candidateIds)
      );
    }

    const savedWorkflowId = await this.indexNewWorkflowDocument({
      initialId: id,
      baseId,
      isUserSupplied: Boolean(workflow.id),
      document: workflowData,
      request,
    });

    await this.logWorkflowChangesAfterWrite({
      workflows: [{ id: savedWorkflowId, document: workflowData }],
      action: WorkflowChangeHistoryAction.workflowCreate,
      spaceId,
      timestamp: now,
      request,
    });

    const { scheduledRevision } = workflowData;
    const scheduleFailures = await scheduleWorkflowTriggers({
      workflowId: savedWorkflowId,
      scheduledRevision,
      shouldUpdate: () =>
        this.isCurrentScheduledRevision(savedWorkflowId, spaceId, scheduledRevision),
      definition,
      enabled: workflowData.enabled,
      valid: workflowData.valid,
      spaceId,
      request,
      taskScheduler: this.deps.getTaskScheduler(),
      logger: this.deps.logger,
    });
    if (scheduleFailures.length > 0) {
      options?.onScheduleFailure?.(savedWorkflowId);
    }

    await this.syncWorkflowPages(
      [{ id: savedWorkflowId, definition: workflowData.definition }],
      workflowData.spaceId,
      request
    );

    return transformStorageDocumentToWorkflowDto(savedWorkflowId, workflowData);
  }

  async bulkCreateWorkflows(
    workflows: CreateWorkflowCommand[],
    spaceId: string,
    request: KibanaRequest,
    options?: { overwrite?: boolean }
  ): Promise<BulkCreateWorkflowsResult> {
    const zodSchema = await this.deps.validationService.getWorkflowZodSchema(
      { loose: false },
      spaceId,
      request
    );
    const authenticatedUser = getAuthenticatedUser(request, this.deps.getSecurity());
    const profileId = await this.deps.getCoreStart().userProfile.getCurrentProfileId({ request });
    const now = new Date();
    const triggerDefinitions = this.deps.workflowsExtensions?.getAllTriggerDefinitions() ?? [];

    const created: WorkflowDetailDto[] = [];
    const failed: BulkFailureEntry[] = [];
    const scheduleFailures: BulkFailureEntry[] = [];
    const validWorkflows: BulkWorkflowEntry[] = [];
    const seenCustomIds = new Set<string>();

    for (let i = 0; i < workflows.length; i++) {
      try {
        const customId = workflows[i].id;
        if (customId) {
          validateWorkflowId(customId);
        }
        const prepared = await prepareWorkflowDocumentFromYaml({
          id: workflows[i].id,
          yaml: workflows[i].yaml,
          zodSchema,
          authenticatedUser,
          now,
          spaceId,
          triggerDefinitions,
          logger: this.deps.logger,
          isManaged: false,
        });

        if (profileId) {
          prepared.workflowData.owner_id = profileId;
          prepared.workflowData.access_control = { access_mode: 'public', entries: [] };
        }

        if (customId) {
          if (seenCustomIds.has(customId))
            throw new Error(`Duplicate workflow id '${customId}' in batch`);
          seenCustomIds.add(customId);
        }

        if (prepared.definition?.settings?.run_as && !options?.overwrite) {
          created.push(
            await this.createWorkflow(workflows[i], spaceId, request, {
              onScheduleFailure: (id) =>
                scheduleFailures.push({ id, index: i, error: SCHEDULE_FAILURE_ERROR }),
            })
          );
        } else {
          validWorkflows.push({
            idx: i,
            id: prepared.id,
            baseId: prepared.id,
            idSource: workflows[i].id ? 'user-supplied' : 'server-generated',
            workflowData: prepared.workflowData,
            definition: prepared.definition,
          });
        }
      } catch (error) {
        failed.push({
          index: i,
          id: workflows[i].id ?? `unknown-${i}`,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const overwrite = options?.overwrite ?? false;
    const { resolvedWorkflows, failures } = await this.resolveAndDeduplicateBulkIds(
      validWorkflows,
      overwrite
    );
    failed.push(...failures);

    const successfullyWritten: SuccessfullyWrittenBulkEntry[] = [];

    if (overwrite) {
      const overwriteResult = await this.executeBulkOverwrite(resolvedWorkflows, spaceId, {
        request,
        timestamp: now,
        profileId: profileId ?? undefined,
      });
      created.push(...overwriteResult.created);
      failed.push(...overwriteResult.failed);
      scheduleFailures.push(...overwriteResult.scheduleFailures);
      successfullyWritten.push(...overwriteResult.successfullyWritten);
    } else {
      // Walk the bulk response across up to TOCTOU_MAX_RETRIES + 1 attempts.
      // Server-generated IDs that lose a concurrent `op_type: 'create'` race are
      // re-resolved against the live index and retried so callers don't see spurious
      // failures from races; user-supplied IDs are surfaced as conflicts because the
      // caller picked the ID and rewriting it would violate their expectation.
      let pending: BulkWorkflowEntry[] = resolvedWorkflows;
      const seenIds = new Set<string>(resolvedWorkflows.map((vw) => vw.id));

      for (let attempt = 0; attempt <= TOCTOU_MAX_RETRIES && pending.length > 0; attempt++) {
        const bulkOperations = pending.map((vw) => ({
          create: { _id: vw.id, document: vw.workflowData },
        }));

        const bulkResponse = await this.deps.workflowStorage.getClient().bulk({
          operations: bulkOperations,
          refresh: 'wait_for',
        });

        const toRetryBaseIds: string[] = [];
        const toRetryEntries: BulkWorkflowEntry[] = [];

        for (let itemIndex = 0; itemIndex < bulkResponse.items.length; itemIndex++) {
          const item = bulkResponse.items[itemIndex];
          const operation = item.create;
          const entry = pending[itemIndex];

          if (!operation?.error) {
            created.push(transformStorageDocumentToWorkflowDto(entry.id, entry.workflowData));
            successfullyWritten.push(entry);
          } else {
            const isVersionConflict = operation.status === OCC_CONFLICT_STATUS_CODE;
            const canRetry = isVersionConflict && entry.idSource === 'server-generated';

            if (canRetry && attempt < TOCTOU_MAX_RETRIES) {
              toRetryBaseIds.push(entry.baseId);
              toRetryEntries.push(entry);
            } else {
              failed.push({
                index: entry.idx,
                id: entry.id,
                error: extractBulkItemError(operation.error),
              });
            }
          }
        }

        if (toRetryEntries.length === 0) {
          pending = [];
          break;
        }

        const reResolved = await resolveUniqueWorkflowIds(toRetryBaseIds, seenIds, (candidateIds) =>
          this.checkExistingIds(candidateIds)
        );
        pending = toRetryEntries.map((entry, i) => ({ ...entry, id: reResolved[i] }));
      }

      if (successfullyWritten.length > 0) {
        await this.logWorkflowChangesAfterWrite({
          workflows: successfullyWritten.map((entry) => ({
            id: entry.id,
            document: entry.workflowData,
          })),
          action: WorkflowChangeHistoryAction.workflowCreate,
          spaceId,
          timestamp: now,
          request,
          correlationId: randomBytes(16).toString('hex'),
        });
      }
    }

    const taskScheduler = this.deps.getTaskScheduler();

    if (overwrite && taskScheduler) {
      // Overwrite may have removed the scheduled trigger or disabled the workflow — sync to drop orphaned tasks.
      const results = await Promise.allSettled(
        successfullyWritten.map((vw) =>
          syncSchedulerAfterSave({
            workflowId: vw.id,
            scheduledRevision: vw.workflowData.scheduledRevision,
            spaceId: vw.workflowData.spaceId,
            request,
            getWorkflow: (wfId, sp) => this.getEsWorkflowForScheduler(wfId, sp),
            shouldUpdate: () =>
              this.isCurrentScheduledRevision(
                vw.id,
                vw.workflowData.spaceId,
                vw.workflowData.scheduledRevision
              ),
            taskScheduler,
            logger: this.deps.logger,
          })
        )
      );
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          const { id, idx } = successfullyWritten[index];
          this.deps.logger.warn(
            `Failed to refresh the schedule for workflow ${id}: ${result.reason}`
          );
          scheduleFailures.push({ id, index: idx, error: SCHEDULE_FAILURE_ERROR });
        }
      });
    } else {
      const workflowsToSchedule = successfullyWritten.filter((vw) =>
        vw.definition?.triggers?.some((t) => t.type === 'scheduled')
      );
      const scheduled = await Promise.allSettled(
        workflowsToSchedule.map((vw) =>
          scheduleWorkflowTriggers({
            workflowId: vw.id,
            scheduledRevision: vw.workflowData.scheduledRevision,
            definition: vw.definition,
            shouldUpdate: () =>
              this.isCurrentScheduledRevision(vw.id, spaceId, vw.workflowData.scheduledRevision),
            enabled: vw.workflowData.enabled,
            valid: vw.workflowData.valid,
            spaceId,
            request,
            taskScheduler,
            logger: this.deps.logger,
          })
        )
      );
      scheduled.forEach((result, index) => {
        const couldNotSchedule = result.status === 'rejected' || result.value.length > 0;
        if (couldNotSchedule) {
          const { id, idx } = workflowsToSchedule[index];
          scheduleFailures.push({ id, index: idx, error: SCHEDULE_FAILURE_ERROR });
        }
      });
    }

    await this.syncWorkflowPages(
      successfullyWritten.map(({ id, workflowData }) => ({
        id,
        definition: workflowData.definition,
      })),
      spaceId,
      request
    );

    return { created, failed, ...(scheduleFailures.length > 0 ? { scheduleFailures } : {}) };
  }

  private async applyWorkflowUpdate(
    id: string,
    workflow: Partial<EsWorkflow>,
    spaceId: string,
    request: KibanaRequest,
    historyAction: WorkflowChangeHistoryActionType,
    { isManaged }: { isManaged: boolean },
    restoreMetadata?: WorkflowRestoreMetadata
  ): Promise<ApplyWorkflowUpdateResult> {
    const authenticatedUser = getAuthenticatedUser(request, this.deps.getSecurity());
    const profileId =
      (await this.deps.getCoreStart().userProfile.getCurrentProfileId({ request })) ?? undefined;
    const now = new Date();
    const scheduledRevision = randomUUID();
    const validationErrors: string[] = [];
    let shouldUpdateScheduler = false;

    const workflowYaml = workflow.yaml;
    const yamlUpdate = workflowYaml
      ? await this.prepareYamlUpdate(workflowYaml, id, spaceId, request, {
          isManaged,
          logger: this.deps.logger,
        })
      : undefined;
    const yamlResult = workflowYaml && yamlUpdate ? { workflowYaml, ...yamlUpdate } : undefined;

    let previousVersion: number | undefined;
    const finalData = await this.readModifyWriteWorkflowDocument(id, spaceId, {
      request,
      getOptions: { includeDeleted: true, includeGlobal: true },
      mutate: (existingSource: WorkflowProperties) => {
        assertWorkflowOperation(
          existingSource,
          'edit',
          profileId,
          this.accessAuditContext(request, id, spaceId)
        );
        let updatedData: Partial<WorkflowProperties> = {
          lastUpdatedBy: authenticatedUser,
          scheduledRevision,
          updated_at: now.toISOString(),
        };

        shouldUpdateScheduler =
          workflow.enabled !== undefined && workflow.enabled !== existingSource.enabled;

        if (yamlResult) {
          updatedData = {
            ...updatedData,
            yaml: yamlResult.workflowYaml,
            ...keepEnabledUnlessDeclared(
              yamlResult.workflowYaml,
              yamlResult,
              workflow.enabled ?? existingSource.enabled
            ),
          };
          validationErrors.length = 0;
          validationErrors.push(...yamlResult.validationErrors);
          shouldUpdateScheduler = shouldUpdateScheduler || yamlResult.shouldUpdateScheduler;
        } else if (!workflowYaml) {
          const fieldResult = applyFieldUpdates(workflow, existingSource);
          updatedData = { ...updatedData, ...fieldResult.patch };
          validationErrors.length = 0;
          validationErrors.push(...fieldResult.validationErrors);
        }

        const merged: WorkflowProperties = { ...existingSource, ...updatedData };
        // Bound to the yaml this save writes, whatever an earlier writer left in the document.
        merged.scheduledDefinitionHash = computeScheduleFingerprint(merged.yaml);
        if (merged.triggerTypes === undefined) {
          merged.triggerTypes = getTriggerTypesFromDefinition(merged.definition) ?? [];
        }
        merged.calledWorkflowIds = getCalledWorkflowIds(merged.definition);
        merged.calledWorkflowIdsIndexed = true;
        previousVersion = existingSource.version;
        return merged;
      },
    });

    if (finalData.version !== previousVersion) {
      await this.logWorkflowChangesAfterWrite({
        workflows: [{ id, document: finalData }],
        action: historyAction,
        spaceId,
        timestamp: now,
        request,
        restoreMetadata,
      });
    }

    await this.syncSchedulerAfterWorkflowUpdate({
      id,
      request,
      finalData,
      shouldUpdateScheduler,
    });

    await this.syncWorkflowPages(
      [{ id, definition: finalData.definition }],
      finalData.spaceId,
      request
    );

    return {
      response: {
        id,
        lastUpdatedAt: finalData.updated_at,
        lastUpdatedBy: finalData.lastUpdatedBy,
        enabled: finalData.enabled,
        validationErrors,
        valid: finalData.valid,
      },
      finalData,
    };
  }

  // Resolves to undefined when the schema to validate against is unavailable.
  private async prepareYamlUpdate(
    workflowYaml: string,
    workflowId: string,
    spaceId: string,
    request: KibanaRequest,
    { isManaged, logger }: { isManaged: boolean; logger?: Logger }
  ): Promise<Awaited<ReturnType<typeof applyYamlUpdate>> | undefined> {
    const zodSchema = await this.deps.validationService.getWorkflowZodSchema(
      { loose: false },
      spaceId,
      request
    );
    if (!zodSchema) {
      return undefined;
    }
    return applyYamlUpdate({
      workflowYaml,
      zodSchema,
      triggerDefinitions: this.deps.workflowsExtensions?.getAllTriggerDefinitions() ?? [],
      workflowId,
      isManaged,
      logger,
    });
  }

  /**
   * Returns the definition that saving `yaml` over the given workflow would store, or null when it
   * would be stored invalid.
   */
  async getDefinitionToStore(
    yaml: string,
    { id, enabled, managed }: { id: string; enabled: boolean; managed: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<EsWorkflow['definition'] | null> {
    const yamlResult = await this.prepareYamlUpdate(yaml, id, spaceId, request, {
      isManaged: managed,
    });
    if (!yamlResult) {
      return null;
    }
    const { valid, definition } = keepEnabledUnlessDeclared(yaml, yamlResult, enabled);
    return valid ? (definition ?? null) : null;
  }

  /** `isManaged` is the stored workflow's: its YAML is validated before the document is read. */
  async updateWorkflow(
    id: string,
    workflow: Partial<EsWorkflow>,
    spaceId: string,
    request: KibanaRequest,
    { isManaged }: { isManaged: boolean }
  ): Promise<UpdatedWorkflowResponseDto> {
    try {
      const { response } = await this.applyWorkflowUpdate(
        id,
        workflow,
        spaceId,
        request,
        WorkflowChangeHistoryAction.workflowUpdate,
        { isManaged }
      );

      return response;
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new Error(`Workflow with id ${id} not found`);
      }
      throw error;
    }
  }

  async restoreWorkflowVersion(
    workflowId: string,
    eventId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<RestoreWorkflowVersionResponseDto> {
    assertWorkflowChangeHistoryEnabled(this.deps.changeHistoryService);

    const history = await this.deps.changeHistoryService.getHistory(spaceId, workflowId, {
      additionalFilters: [{ term: { 'event.id': eventId } }],
      size: 1,
    });

    if (history.total !== 1 || history.items.length !== 1) {
      throw new WorkflowHistoryEventNotFoundError(workflowId, eventId);
    }

    const historyEvent = history.items[0];
    if (historyEvent.object.type !== WORKFLOW_CHANGE_HISTORY_OBJECT_TYPE) {
      throw new WorkflowHistoryEventNotFoundError(workflowId, eventId);
    }

    const yaml = extractRestoreSnapshotYaml(historyEvent.object.snapshot);
    if (!yaml) {
      throw new InvalidYamlSchemaError('Historical snapshot has no YAML to restore.');
    }

    const sequence = historyEvent.object.sequence;

    const { response, finalData } = await this.applyWorkflowUpdate(
      workflowId,
      { yaml },
      spaceId,
      request,
      WorkflowChangeHistoryAction.workflowRestore,
      // The API refuses to restore managed workflows.
      { isManaged: false },
      {
        eventId,
        ...(sequence != null ? { sequence } : {}),
      }
    );

    if (finalData.version == null) {
      throw new Error(`Workflow '${workflowId}' is missing version after restore.`);
    }

    return {
      ...response,
      version: finalData.version,
    };
  }

  async deleteWorkflows(
    ids: string[],
    spaceId: string,
    options?: DeleteWorkflowsOptions,
    request?: KibanaRequest
  ): Promise<DeleteWorkflowsResponse> {
    const profileId = request
      ? ((await this.deps.getCoreStart().userProfile.getCurrentProfileId({ request })) ?? undefined)
      : undefined;
    const isAdmin =
      options?.force === true &&
      (await isEntityAccessControlAdmin(this.deps.getCoreStart(), request, this.deps.authz));
    const deletionOptions = { ...options, profileId, request, isAdmin };
    const result = await this.deleteWorkflowsWithBindings(ids, spaceId, deletionOptions);
    await this.retireWorkflowPages(result.successfulIds ?? [], spaceId, request);
    return result;
  }

  private async deleteWorkflowsWithBindings(
    ids: string[],
    spaceId: string,
    deletionOptions: WorkflowDeletionOptions
  ): Promise<DeleteWorkflowsResponse> {
    const { profileId, request, isAdmin, force } = deletionOptions;
    const bindings = this.deps.getServiceAccountBindings?.();
    if (!bindings) return this.deleteWorkflowDocuments(ids, spaceId, deletionOptions);
    const result: DeleteWorkflowsResponse = {
      total: ids.length,
      deleted: 0,
      failures: [],
      successfulIds: [],
    };
    const batch = ids.length > 1;
    const versionedById = new Map<string, VersionedWorkflowDocument>();
    if (batch) {
      const { must, must_not } = buildWorkflowFilters({
        ids,
        space: { id: spaceId },
        deleted: 'all',
      });
      const response = await this.deps.workflowStorage.getClient().search({
        query: { bool: { must, must_not } },
        seq_no_primary_term: true,
        size: ids.length,
        track_total_hits: false,
      });
      response.hits.hits.forEach((hit) => {
        if (!hit._id || !hit._source) return;
        if (hit._seq_no == null || hit._primary_term == null)
          throw new Error(`Missing workflow revision for ${hit._id}.`);
        versionedById.set(hit._id, {
          source: hit._source,
          seqNo: hit._seq_no,
          primaryTerm: hit._primary_term,
        });
      });
    }
    const unboundSoftDeletes: OccWorkflowHit[] = [];
    const deleteWorkflow = async (id: string): Promise<void> => {
      try {
        // Authorize and delete the same revision, including initially unbound workflows.
        const versioned = batch
          ? versionedById.get(id)
          : await this.getWorkflowDocumentWithVersion(id, spaceId, {
              includeDeleted: true,
            });
        if (!versioned) return;
        // A workflow the caller cannot read is treated like a missing one.
        if (getWorkflowAccessDecisions(versioned.source, profileId, isAdmin).read === 'denied') {
          return;
        }
        assertWorkflowOperation(
          versioned.source,
          getWorkflowDeleteOperation(versioned.source, force),
          profileId,
          this.accessAuditContext(request, id, spaceId),
          isAdmin
        );
        const accountId = versioned.source.definition?.settings?.run_as;
        if (batch && !accountId && !force) {
          unboundSoftDeletes.push({
            _id: id,
            _source: versioned.source,
            seqNo: versioned.seqNo,
            primaryTerm: versioned.primaryTerm,
          });
          return;
        }
        if (accountId) {
          await ensureWorkflowServiceAccountMutationAuthorized(this.deps.getCoreStart(), request);
          // Deleting removes the binding, so an execution that is still running or paused could
          // never mint its service account again.
          const executions = await this.deps.executionQueryService.getWorkflowExecutions(
            { workflowId: id, statuses: [...NonTerminalExecutionStatuses], size: 1 },
            spaceId
          );
          if (executions.total > 0) {
            throw new WorkflowConflictError(
              `Cannot ${force ? 'force-delete' : 'delete'} workflow with running executions: ${id}`,
              id
            );
          }
        }
        await withWorkflowBindingChange({
          getSpaceId: this.deps.getSpaceId,
          bindings,
          core: this.deps.getCoreStart(),
          logger: this.deps.logger,
          workflowId: id,
          spaceId,
          request,
          previousAccountId: accountId,
          getWorkflowRevision: () => this.getWorkflowRevision(id, spaceId),
          write: async () => {
            const item = await this.deleteWorkflowDocuments(
              [id],
              spaceId,
              deletionOptions,
              versioned,
              undefined,
              batch
            );
            if (item.deleted !== 1)
              throw new Error(item.failures[0]?.error ?? 'Workflow deletion failed.');
            result.deleted += item.deleted;
            result.successfulIds?.push(id);
          },
        });
      } catch (error) {
        const deletionError =
          !(error instanceof WorkflowConflictError) && isElasticsearchWriteConflict(error)
            ? new WorkflowConflictError(
                'Workflow changed during deletion. Retry with the latest version.',
                id
              )
            : error;
        if (ids.length === 1) throw deletionError;
        result.failures.push({
          id,
          error: deletionError instanceof Error ? deletionError.message : String(deletionError),
        });
      }
    };
    await pMap([...new Set(ids)], deleteWorkflow, { concurrency: 10 });
    if (unboundSoftDeletes.length > 0) {
      const deleted = await this.deleteWorkflowDocuments(
        unboundSoftDeletes.map((hit) => hit._id),
        spaceId,
        deletionOptions,
        undefined,
        unboundSoftDeletes,
        true
      );
      result.deleted += deleted.deleted;
      result.successfulIds?.push(...(deleted.successfulIds ?? []));
      result.failures.push(...deleted.failures);
    }
    if (batch)
      await cleanupDeletedWorkflows(result.successfulIds ?? [], {
        force: force ?? false,
        spaceId,
        taskScheduler: this.deps.getTaskScheduler(),
        ...(force ? { shouldRemoveTask: (id: string) => this.hasNoLiveScheduledWorkflow(id) } : {}),
        workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
        stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
        logger: this.deps.logger,
      });
    return result;
  }

  /**
   * Creates and retires pages after a write, for the written workflows with a page trigger. The
   * others have no pages: a save retires the pages it drops before its write. A failure only logs:
   * the workflow write already happened, and the resolver checks that the trigger is still there.
   * Syncs from the stored workflow, not the written one, so a slow sync cannot retire the page
   * of a newer save.
   * shortcut: a save that lands between this read and the sync can still lose its page until its
   * next save; a version guard on the sync closes that if it shows up.
   */
  private async syncWorkflowPages(
    written: Array<{ id: string; definition: WorkflowProperties['definition'] }>,
    spaceId: string,
    request: KibanaRequest | undefined
  ): Promise<void> {
    const { pagesSystemClient } = this.deps;
    const ids = written.filter(({ definition }) => hasPageTrigger(definition)).map(({ id }) => id);
    if (!pagesSystemClient || ids.length === 0) return;
    let workflows: WorkflowDetailDto[];
    try {
      // A workflow deleted or moved since the write is missing: the delete or the move handles it.
      workflows = await this.getWorkflowsByIds(ids, spaceId);
    } catch (error) {
      this.deps.logger.error(`Failed to read workflows [${ids.join(', ')}] for the page sync`, {
        error,
      });
      return;
    }
    await pMap(
      workflows,
      async ({ id, createdAt, definition, valid }) => {
        try {
          await pagesSystemClient.syncWorkflowPages({
            workflowId: id,
            workflowCreatedAt: createdAt,
            spaceId,
            definition,
            valid,
            request,
          });
        } catch (error) {
          this.deps.logger.error(`Failed to sync the pages of workflow [${id}]`, { error });
        }
      },
      { concurrency: 10 }
    );
  }

  /**
   * Retires the pages a write drops, and unpublishes them on an invalid save, right before the
   * write and after every write gate passed. A failure fails the write, so a page never stays
   * live by mistake.
   */
  private async updatePagesBeforeWrite(
    id: string,
    previous: WorkflowProperties | null | undefined,
    next: WorkflowProperties,
    request: KibanaRequest | undefined
  ): Promise<void> {
    const { pagesSystemClient } = this.deps;
    if (!pagesSystemClient || !previous) return;
    // A move or a revive starts without the old pages.
    if (previous.deleted_at || previous.spaceId !== next.spaceId) {
      await pagesSystemClient.retireWorkflowPages({
        workflowIds: [id],
        spaceId: previous.spaceId,
        reason: previous.deleted_at ? 'workflow_revived' : 'workflow_moved',
        request,
      });
      return;
    }
    if (!next.valid) {
      // An invalid workflow cannot serve a page. Unpublishing keeps the secret, so an admin can
      // publish the same link again after a fix.
      if (previous.valid && hasPageTrigger(previous.definition)) {
        await pagesSystemClient.unpublishWorkflowPages({
          workflowId: id,
          spaceId: next.spaceId,
          request,
        });
      }
      return;
    }
    // A save that keeps every page of a valid stored definition has nothing to retire. Disables
    // and field updates skip the page store this way, so it can never block them.
    const kept = getPageIds(next.definition);
    if (
      previous.valid &&
      [...getPageIds(previous.definition)].every((pageId) => kept.has(pageId))
    ) {
      return;
    }
    await pagesSystemClient.retireRemovedPages({
      workflowId: id,
      spaceId: next.spaceId,
      definition: next.definition,
      request,
    });
  }

  private async retireWorkflowPages(
    workflowIds: string[],
    spaceId: string,
    request: KibanaRequest | undefined
  ): Promise<void> {
    const { pagesSystemClient } = this.deps;
    if (!pagesSystemClient || workflowIds.length === 0) return;
    try {
      await pagesSystemClient.retireWorkflowPages({
        workflowIds,
        spaceId,
        reason: 'workflow_deleted',
        request,
      });
    } catch (error) {
      this.deps.logger.error(
        `Failed to retire the pages of deleted workflows [${workflowIds.join(', ')}]`,
        { error }
      );
    }
  }

  private accessAuditContext(
    request: KibanaRequest | undefined,
    id: string,
    spaceId?: string
  ): WorkflowAccessAuditContext {
    return { core: this.deps.getCoreStart(), request, id, spaceId };
  }

  /** Reports an overwrite of a workflow the caller cannot read like an id that is already taken. */
  private assertCanOverwrite(
    existing: WorkflowProperties,
    id: string,
    spaceId: string | undefined,
    profileId: string | undefined,
    request: KibanaRequest | undefined
  ): void {
    try {
      assertWorkflowOperation(
        existing,
        'edit',
        profileId,
        this.accessAuditContext(request, id, spaceId)
      );
    } catch (error) {
      if (
        error instanceof WorkflowAccessDeniedError &&
        getWorkflowAccessDecisions(existing, profileId).read === 'denied'
      ) {
        throw new WorkflowConflictError(`Workflow with id '${id}' already exists`, id);
      }
      throw error;
    }
  }

  private async deleteWorkflowDocuments(
    ids: string[],
    spaceId: string,
    options?: WorkflowDeletionOptions,
    versionedWorkflow?: VersionedWorkflowDocument,
    guardedBatch?: OccWorkflowHit[],
    deferCleanup = false
  ): Promise<DeleteWorkflowsResponse> {
    return deleteWorkflows({
      ids,
      spaceId,
      guardedBatch,
      deferCleanup,
      ...(versionedWorkflow
        ? {
            guardedDelete: {
              id: ids[0],
              document: versionedWorkflow.source,
              seqNo: versionedWorkflow.seqNo,
              primaryTerm: versionedWorkflow.primaryTerm,
              deleteDocument: async (seqNo: number, primaryTerm: number) => {
                await this.deps.getCoreStart().elasticsearch.client.asInternalUser.delete({
                  index: workflowIndexName,
                  id: ids[0],
                  if_seq_no: seqNo,
                  if_primary_term: primaryTerm,
                  refresh: true,
                });
              },
            },
          }
        : {}),
      force: options?.force ?? false,
      purgeExecutions: options?.purgeExecutions,
      acknowledgeAclLoss: options?.acknowledgeAclLoss ?? false,
      assertCanDelete: (workflow, id) =>
        assertWorkflowOperation(
          workflow,
          getWorkflowDeleteOperation(workflow, options?.force),
          options?.profileId,
          this.accessAuditContext(options?.request, id, spaceId),
          options?.force === true && options?.isAdmin
        ),
      storage: this.deps.workflowStorage,
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      taskScheduler: this.deps.getTaskScheduler(),
      ...(options?.force
        ? { shouldRemoveTask: (id: string) => this.hasNoLiveScheduledWorkflow(id) }
        : {}),
      logger: this.deps.logger,
      getWorkflowExecutions: (params, sp) =>
        this.deps.executionQueryService.getWorkflowExecutions(params, sp),
    });
  }

  /** Disables one workflow, including a soft-deleted one, and unschedules its triggers. */
  async disableWorkflow(id: string, spaceId: string): Promise<void> {
    const disabled = await this.readModifyWriteWorkflowDocument(id, spaceId, {
      mutate: mutateWorkflowToDisabled,
      getOptions: { includeDeleted: true },
    });
    await unscheduleWorkflowTasks([id], this.deps.getTaskScheduler(), () =>
      this.isDisabledAtRevision(id, disabled.spaceId, disabled.scheduledRevision)
    );
  }

  /**
   * Switches a managed workflow off without a request, refusing any write that changes more than
   * `enabled`. Resolves to the written document, or `null` without writing when the guarded read
   * finds the workflow missing, soft-deleted, unmanaged, or already off.
   */
  async disableManagedWorkflowWithoutRequest(
    id: string,
    spaceId: string,
    expectedOwnership: ManagedWorkflowOrphan
  ): Promise<WorkflowProperties | null> {
    const written = await this.runOccWrite(id, async () => {
      const writer = this.getReadModifyWriteOccWriter(
        spaceId,
        undefined,
        undefined,
        undefined,
        expectedOwnership
      );
      try {
        return await writer.readModifyWrite({
          id,
          mutate: (existing) => {
            // Decided on every OCC attempt, so a concurrent switch-off or delete skips the write.
            if (!existing.managed || !existing.enabled) {
              throw NOTHING_TO_DISABLE;
            }
            return applyWorkflowVersion(mutateWorkflowToDisabled(existing), existing);
          },
        });
      } catch (error) {
        if (error === NOTHING_TO_DISABLE || this.isWorkflowDocumentNotFoundError(error, id)) {
          return null;
        }
        throw error;
      }
    });
    if (!written) {
      return null;
    }
    await unscheduleWorkflowTasks([id], this.deps.getTaskScheduler(), () =>
      this.isDisabledAtRevision(id, written.document.spaceId, written.document.scheduledRevision)
    );
    return written.document;
  }

  /**
   * Force-deletes a managed orphan without a request. Any service account binding is left for the
   * platform to reap, since removing it requires a user request. Resolves to whether a workflow
   * was deleted.
   */
  async deleteManagedOrphan(
    id: string,
    spaceId: string,
    orphan: ManagedWorkflowOrphan
  ): Promise<boolean> {
    const versioned = await this.getWorkflowDocumentWithVersion(id, spaceId, {
      includeDeleted: true,
    });
    if (!versioned) return false;
    ensureManagedOrphanUnchanged({ document: versioned.source, orphan, spaceId });
    const result = await this.deleteWorkflowDocuments(
      [id],
      spaceId,
      { force: true, purgeExecutions: false },
      versioned
    );
    if (result.deleted !== 1) {
      throw new Error(result.failures[0]?.error ?? 'Workflow deletion failed.');
    }
    return true;
  }

  async disableAllWorkflows(
    spaceId?: string,
    request?: KibanaRequest
  ): Promise<{
    total: number;
    disabled: number;
    failures: Array<{ id: string; error: string }>;
  }> {
    const profileId = request
      ? ((await this.deps.getCoreStart().userProfile.getCurrentProfileId({ request })) ?? undefined)
      : undefined;
    let canModifyBoundWorkflows = !request;
    if (request && this.deps.getServiceAccountBindings?.()?.isEnabled()) {
      const privileges = await this.deps
        .getCoreStart()
        .elasticsearch.client.asScoped(request)
        .asCurrentUser.security.hasPrivileges({ cluster: ['manage_security'] });
      canModifyBoundWorkflows = privileges.has_all_requested;
    }
    const result = await disableAllWorkflows({
      ...(request
        ? {
            accessControlFilter: buildEntityReadAccessQuery({
              profileId,
              ...WORKFLOW_READ_ACCESS_QUERY,
            }),
            assertCanEdit: (workflow: WorkflowProperties, id: string) =>
              assertWorkflowOperation(
                workflow,
                'edit',
                profileId,
                this.accessAuditContext(request, id, workflow.spaceId)
              ),
          }
        : {}),
      storage: this.deps.workflowStorage,
      taskScheduler: this.deps.getTaskScheduler(),
      shouldRemoveTask: (id: string, document: WorkflowProperties) =>
        this.isDisabledAtRevision(id, document.spaceId, document.scheduledRevision),
      logger: this.deps.logger,
      spaceId,
      canModifyBoundWorkflows,
    });

    if (spaceId && result.disabledWorkflows.length > 0) {
      await this.logWorkflowChangesAfterWrite({
        workflows: result.disabledWorkflows,
        action: WorkflowChangeHistoryAction.workflowUpdate,
        spaceId,
        timestamp: new Date(),
        correlationId: randomBytes(16).toString('hex'),
        request,
      });
    }

    return {
      total: result.total,
      disabled: result.disabled,
      failures: result.failures,
    };
  }

  private async isCurrentScheduledRevision(
    id: string,
    spaceId: string,
    revision: string | undefined
  ): Promise<boolean> {
    if (!revision) {
      return false;
    }
    try {
      const { _source: source } = await this.deps
        .getCoreStart()
        .elasticsearch.client.asInternalUser.get<
          Pick<WorkflowProperties, 'scheduledRevision' | 'spaceId' | 'deleted_at'>
        >({
          id,
          index: workflowIndexName,
          realtime: true,
          _source_includes: ['scheduledRevision', 'spaceId', 'deleted_at'],
        });
      return (
        source?.spaceId === spaceId && !source.deleted_at && source.scheduledRevision === revision
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Whether a workflow is still disabled with the revision it had when it was disabled. Disabling
   * keeps the revision and every later save that could enable it generates a new one, so this
   * only holds while no save has refreshed the workflow's schedule since. A workflow that no
   * longer exists has no schedule to keep.
   */
  private async isDisabledAtRevision(
    id: string,
    spaceId: string,
    revision: string | undefined
  ): Promise<boolean> {
    try {
      const { _source: source } = await this.deps
        .getCoreStart()
        .elasticsearch.client.asInternalUser.get<
          Pick<WorkflowProperties, 'enabled' | 'scheduledRevision' | 'spaceId'>
        >({
          id,
          index: workflowIndexName,
          realtime: true,
          _source_includes: ['enabled', 'scheduledRevision', 'spaceId'],
        });
      return (
        source?.spaceId === spaceId && !source.enabled && source.scheduledRevision === revision
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return true;
      }
      throw error;
    }
  }

  /**
   * Whether no live workflow could own the scheduled task of this id. A hard delete frees the id,
   * so a workflow created again under it can take the task over. Only one that is live, enabled,
   * valid and scheduled can: it has, or is about to create, a schedule to put in its place. Any
   * other leaves the old task with nothing to run, so a cleanup that was about to remove it must
   * go ahead. Ids are unique across spaces, so the space does not matter.
   */
  private async hasNoLiveScheduledWorkflow(id: string): Promise<boolean> {
    try {
      const { _source: source } = await this.deps
        .getCoreStart()
        .elasticsearch.client.asInternalUser.get<
          Pick<WorkflowProperties, 'deleted_at' | 'enabled' | 'valid' | 'triggerTypes'>
        >({
          id,
          index: workflowIndexName,
          realtime: true,
          _source_includes: ['deleted_at', 'enabled', 'valid', 'triggerTypes'],
        });
      return !(
        source &&
        !source.deleted_at &&
        source.enabled &&
        source.valid &&
        source.triggerTypes?.includes('scheduled')
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return true;
      }
      throw error;
    }
  }

  private async getEsWorkflowForScheduler(id: string, spaceId: string): Promise<EsWorkflow | null> {
    const { must } = buildWorkflowFilters({
      ids: [id],
      space: { id: spaceId },
    });
    const response = await this.deps.workflowStorage.getClient().search({
      query: { bool: { must } },
      size: 1,
      track_total_hits: false,
      allow_partial_search_results: false,
    });
    if (response.timed_out || response._shards?.failed > 0) {
      throw new Error(`Could not read workflow ${id} from an incomplete search.`);
    }
    const hit = response.hits.hits[0];
    if (!hit?._id || !hit._source) {
      return null;
    }
    const source = hit._source;
    return {
      id: hit._id,
      name: source.name,
      description: source.description,
      enabled: source.enabled,
      tags: source.tags,
      yaml: source.yaml,
      definition: source.definition ?? undefined,
      createdBy: source.createdBy,
      lastUpdatedBy: source.lastUpdatedBy,
      ...(source.scheduledRevision ? { scheduledRevision: source.scheduledRevision } : {}),
      valid: source.valid,
      deleted_at: source.deleted_at,
      createdAt: new Date(source.created_at),
      lastUpdatedAt: new Date(source.updated_at),
    };
  }

  private async syncSchedulerAfterWorkflowUpdate(params: {
    id: string;
    request: KibanaRequest;
    finalData: WorkflowProperties;
    shouldUpdateScheduler: boolean;
  }): Promise<void> {
    const { id, request, finalData, shouldUpdateScheduler } = params;
    const schedulerSpaceId = finalData.spaceId;
    const shouldRefreshScheduledTaskCredentials =
      Boolean(finalData.definition) &&
      finalData.valid &&
      finalData.enabled &&
      hasScheduledTriggers(finalData.definition?.triggers ?? []);
    if (!shouldUpdateScheduler && !shouldRefreshScheduledTaskCredentials) {
      return;
    }

    const taskScheduler = this.deps.getTaskScheduler();
    if (!taskScheduler) {
      this.deps.logger.warn(
        `Skipping scheduler sync for workflow ${id} in space ${schedulerSpaceId}: task scheduler is unavailable`
      );
      return;
    }

    await syncSchedulerAfterSave({
      workflowId: id,
      scheduledRevision: finalData.scheduledRevision,
      spaceId: schedulerSpaceId,
      request,
      getWorkflow: (wfId, sp) => this.getEsWorkflowForScheduler(wfId, sp),
      shouldUpdate: () =>
        this.isCurrentScheduledRevision(id, schedulerSpaceId, finalData.scheduledRevision),
      taskScheduler,
      logger: this.deps.logger,
    });
  }
  private isExistingWorkflowInTargetSpace(hit: OccWorkflowHit, targetSpaceId: string): boolean {
    const documentSpaceId = hit._source.spaceId;
    return documentSpaceId === targetSpaceId || documentSpaceId === GLOBAL_WORKFLOW_SPACE_ID;
  }

  private buildBulkOverwriteDocument(
    prepared: WorkflowProperties,
    existing: WorkflowProperties
  ): WorkflowProperties {
    const document: WorkflowProperties = {
      ...prepared,
      created_at: existing.created_at,
      createdBy: existing.createdBy,
      owner_id: existing.owner_id,
      access_control: existing.access_control,
    };
    // A rewrite generates a uid. Keep the stored one, and leave a document that
    // never had one linked by workflow id.
    if (existing.workflowUid) {
      document.workflowUid = existing.workflowUid;
    } else {
      delete document.workflowUid;
    }
    return applyWorkflowVersion(document, existing);
  }

  private async executeBulkOverwrite(
    entries: BulkWorkflowEntry[],
    spaceId: string,
    params: { request: KibanaRequest; timestamp: Date; profileId?: string }
  ): Promise<{
    created: WorkflowDetailDto[];
    failed: BulkFailureEntry[];
    scheduleFailures: BulkFailureEntry[];
    successfullyWritten: SuccessfullyWrittenBulkEntry[];
  }> {
    const created: WorkflowDetailDto[] = [];
    const failed: BulkFailureEntry[] = [];
    const scheduleFailures: BulkFailureEntry[] = [];
    const successfullyWritten: SuccessfullyWrittenBulkEntry[] = [];
    const historyEntries: Array<{
      id: string;
      document: WorkflowProperties;
      action: WorkflowChangeHistoryActionType;
    }> = [];

    if (entries.length === 0) {
      return { created, failed, scheduleFailures, successfullyWritten };
    }

    const client = this.deps.workflowStorage.getClient();
    const { profileId } = params;
    const { refreshed: occHits } = await fetchOccHitsByIds(
      client,
      entries.map((entry) => entry.id)
    );
    const occHitById = new Map(occHits.map((hit) => [hit._id, hit]));

    const newEntries = entries.filter((entry) => !occHitById.has(entry.id));
    for (let index = newEntries.length - 1; index >= 0; index--) {
      const entry = newEntries[index];
      if (entry.definition?.settings?.run_as) {
        newEntries.splice(index, 1);
        try {
          created.push(
            await this.createWorkflow(
              { id: entry.id, yaml: entry.workflowData.yaml },
              spaceId,
              params.request,
              {
                onScheduleFailure: (id) =>
                  scheduleFailures.push({ id, index: entry.idx, error: SCHEDULE_FAILURE_ERROR }),
              }
            )
          );
        } catch (error) {
          failed.push({
            index: entry.idx,
            id: entry.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    const existingEntries = entries.filter((entry) => occHitById.has(entry.id));
    const inSpaceUpdateEntries: BulkWorkflowEntry[] = [];
    const crossSpaceOverwriteEntries: Array<{ entry: BulkWorkflowEntry; occHit: OccWorkflowHit }> =
      [];

    for (const entry of existingEntries) {
      const occHit = occHitById.get(entry.id);
      if (occHit) {
        if (this.isExistingWorkflowInTargetSpace(occHit, spaceId)) {
          inSpaceUpdateEntries.push(entry);
        } else {
          if (occHit._source.definition?.settings?.run_as || entry.definition?.settings?.run_as) {
            failed.push({
              index: entry.idx,
              id: entry.id,
              error:
                'A bound workflow cannot be overwritten across spaces. Create it with a new ID in the destination space.',
            });
          } else {
            crossSpaceOverwriteEntries.push({ entry, occHit });
          }
        }
      }
    }
    const bulkOverwriteGetOptions: WorkflowDocumentGetOptions = {
      includeDeleted: true,
      includeGlobal: true,
    };

    if (newEntries.length > 0) {
      const operations = newEntries.map((entry) => ({
        create: {
          _id: entry.id,
          document: applyWorkflowVersion(entry.workflowData, undefined),
        },
      }));
      const bulkResponse = await client.bulk({
        operations,
        refresh: 'wait_for',
      });

      for (let itemIndex = 0; itemIndex < bulkResponse.items.length; itemIndex++) {
        const operation = bulkResponse.items[itemIndex].create;
        const entry = newEntries[itemIndex];
        const document = operations[itemIndex].create.document;

        if (!operation?.error) {
          created.push(transformStorageDocumentToWorkflowDto(entry.id, document));
          successfullyWritten.push({ ...entry, workflowData: document });
          historyEntries.push({
            id: entry.id,
            document,
            action: WorkflowChangeHistoryAction.workflowCreate,
          });
        } else {
          failed.push({
            index: entry.idx,
            id: entry.id,
            error: extractBulkItemError(operation.error),
          });
        }
      }
    }

    if (inSpaceUpdateEntries.length > 0) {
      for (const entry of inSpaceUpdateEntries) {
        const prepared = entry.workflowData;
        try {
          let previousVersion: number | undefined;
          const document = await this.readModifyWriteWorkflowDocument(entry.id, spaceId, {
            getOptions: bulkOverwriteGetOptions,
            request: params.request,
            mutate: (existing) => {
              previousVersion = existing.version;
              this.assertCanOverwrite(existing, entry.id, spaceId, profileId, params.request);
              return this.buildBulkOverwriteDocument(prepared, existing);
            },
          });
          created.push(transformStorageDocumentToWorkflowDto(entry.id, document));
          successfullyWritten.push({ ...entry, workflowData: document });
          if (document.version !== previousVersion) {
            historyEntries.push({
              id: entry.id,
              document,
              action: WorkflowChangeHistoryAction.workflowUpdate,
            });
          }
        } catch (error) {
          failed.push({
            index: entry.idx,
            id: entry.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    if (crossSpaceOverwriteEntries.length > 0) {
      for (const { entry, occHit } of crossSpaceOverwriteEntries) {
        try {
          this.assertCanOverwrite(
            occHit._source,
            entry.id,
            occHit._source.spaceId,
            profileId,
            params.request
          );
          const document = await this.writeWorkflowDocumentWithOcc(entry.id, spaceId, {
            previousDocument: occHit._source,
            request: params.request,
            document: this.buildBulkOverwriteDocument(entry.workflowData, occHit._source),
            ifSeqNo: occHit.seqNo,
            ifPrimaryTerm: occHit.primaryTerm,
          });
          created.push(transformStorageDocumentToWorkflowDto(entry.id, document));
          successfullyWritten.push({ ...entry, workflowData: document });
          if (document.version !== occHit._source.version) {
            historyEntries.push({
              id: entry.id,
              document,
              action: WorkflowChangeHistoryAction.workflowUpdate,
            });
          }
        } catch (error) {
          failed.push({
            index: entry.idx,
            id: entry.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    if (historyEntries.length > 0) {
      const actionsById = new Map(historyEntries.map((entry) => [entry.id, entry.action] as const));
      await this.logWorkflowChangesAfterWrite({
        workflows: historyEntries.map(({ id, document }) => ({ id, document })),
        getAction: (id) => actionsById.get(id) ?? WorkflowChangeHistoryAction.workflowUpdate,
        spaceId,
        timestamp: params.timestamp,
        request: params.request,
        correlationId: randomBytes(16).toString('hex'),
      });
    }

    return { created, failed, scheduleFailures, successfullyWritten };
  }

  private async resolveAndDeduplicateBulkIds(
    validWorkflows: readonly BulkWorkflowEntry[],
    overwrite: boolean
  ): Promise<{ resolvedWorkflows: BulkWorkflowEntry[]; failures: BulkFailureEntry[] }> {
    const failures: BulkFailureEntry[] = [];

    const { serverGenerated, userSupplied } = partitionByIdSource(validWorkflows);
    const seenIds = new Set<string>(userSupplied.map((wf) => wf.id));

    let resolvedServerGen = serverGenerated;
    if (serverGenerated.length > 0) {
      const resolvedIds = await resolveUniqueWorkflowIds(
        serverGenerated.map((wf) => wf.id),
        seenIds,
        (candidateIds) => this.checkExistingIds(candidateIds)
      );
      resolvedServerGen = serverGenerated.map((wf, i) => ({ ...wf, id: resolvedIds[i] }));
    }

    const resolvedById = new Map(resolvedServerGen.map((wf, i) => [serverGenerated[i], wf]));
    let workflows: BulkWorkflowEntry[] = validWorkflows.map((wf) => resolvedById.get(wf) ?? wf);

    if (!overwrite && userSupplied.length > 0) {
      const existingUserIds = await this.checkExistingIds(userSupplied.map((wf) => wf.id));
      const conflictResult = removeConflictingIds(workflows, existingUserIds);
      workflows = conflictResult.kept;
      failures.push(...conflictResult.removed);
    }

    const dedupResult = deduplicateUserIds(workflows);
    workflows = dedupResult.kept;
    failures.push(...dedupResult.removed);

    return { resolvedWorkflows: workflows, failures };
  }

  /**
   * Indexes a new workflow with `op_type: 'create'` so that ES rejects the write
   * with a 409 if another concurrent caller has already taken `_id` since our
   * collision check ran. This closes the TOCTOU window between
   * `resolveUniqueWorkflowIds`/`checkExistingIds` and `index()`.
   *
   * Behavior on conflict:
   * - User-supplied ID: surface a `WorkflowConflictError` (the user picked the ID,
   *   so silently rewriting it would violate caller expectations).
   * - Server-generated ID: re-resolve from the original `baseId` and retry.
   *   The resolver picks the next available `baseId-N` candidate, so the human
   *   readability of the ID is preserved.
   */
  private async indexNewWorkflowDocument(params: {
    initialId: string;
    baseId: string;
    isUserSupplied: boolean;
    document: WorkflowProperties;
    request?: KibanaRequest;
  }): Promise<string> {
    const { baseId, isUserSupplied, document } = params;
    let id = params.initialId;
    const seenIds = new Set<string>();

    for (let attempt = 0; attempt <= TOCTOU_MAX_RETRIES; attempt++) {
      try {
        await this.indexWorkflowDocument(id, document, { create: true, request: params.request });
        return id;
      } catch (error) {
        if (!isElasticsearchWriteConflict(error)) {
          throw error;
        }
        if (isUserSupplied) {
          throw new WorkflowConflictError(`Workflow with id '${id}' already exists`, id);
        }
        seenIds.add(id);
        const [resolved] = await resolveUniqueWorkflowIds([baseId], seenIds, (candidateIds) =>
          this.checkExistingIds(candidateIds)
        );
        if (resolved === id) {
          // Resolver returned the same ID we just lost on — guard against an infinite loop
          // (shouldn't happen because we passed it via seenIds, but be defensive).
          throw new WorkflowConflictError(
            `Failed to allocate a unique workflow id after ${attempt + 1} attempts`,
            id
          );
        }
        id = resolved;
      }
    }

    throw new WorkflowConflictError(
      `Failed to allocate a unique workflow id after ${TOCTOU_MAX_RETRIES + 1} attempts`,
      id
    );
  }

  /**
   * Public surface of {@link checkExistingIds} for use by the import-preflight
   * dryRun branch. Returns the subset of the given candidate IDs that already
   * exist in the index — including soft-deleted tombstones and cross-space
   * documents — matching the same existence semantics enforced by the write path.
   */
  async findExistingWorkflowIds(ids: string[]): Promise<string[]> {
    const existing = await this.checkExistingIds(ids);
    return [...existing];
  }

  /**
   * Checks which of the given candidate IDs already exist in the workflow index.
   * The lookup is intentionally:
   *
   * - **Index-wide (no `spaceId` filter)**: workflow IDs are surfaced to users as
   *   "human-readable IDs", so they must stay globally unique. The ES `_id` is
   *   unique per index regardless of the document's `spaceId` field, so this
   *   query matches the index's real uniqueness boundary. A document with the
   *   same `_id` in any space — even one the caller cannot read — would still
   *   collide on write.
   * - **Inclusive of soft-deleted documents (tombstones)**: the `ids` query
   *   matches purely by `_id`, which is preserved on soft-delete. We rely on
   *   that here: re-using the ID of a soft-deleted workflow would (a) silently
   *   resurrect the tombstone or (b) be rejected by `op_type: 'create'`, both
   *   of which are wrong for a "globally unique human-readable ID" contract.
   */
  private async checkExistingIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) {
      return new Set();
    }

    const response = await this.deps.workflowStorage.getClient().search({
      query: { ids: { values: ids } },
      size: ids.length,
      track_total_hits: false,
    });

    return new Set(response.hits.hits.map((hit) => hit._id).filter((id): id is string => !!id));
  }
}
