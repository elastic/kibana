/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { EsWorkflow, WorkflowDetailDto } from '../..';
import { storedWorkflowAccessControlSchema } from '../../common/access_control';
import { runAsOwnerSchema } from '../../common/run_as_permissions';
import { parseTemplateOriginFields, pickWorkflowDocumentVersion } from '../../common/utils';
import { GLOBAL_WORKFLOW_SPACE_ID, WORKFLOW_INDEX_NAME } from '../constants';
import { buildWorkflowFilters } from '../lib/workflow_filters';
import type { ManagedFilter } from '../lib/workflow_filters';

export interface WorkflowRepositoryOptions {
  esClient: ElasticsearchClient;
  logger: Logger;
  indexName: string;
}

export type WorkflowRepositoryParams = Omit<WorkflowRepositoryOptions, 'indexName'> & {
  indexName?: string;
};

export interface WorkflowLookupOptions {
  includeGlobal?: boolean;
  managedFilter?: ManagedFilter;
}

type ExecutionState = Pick<
  EsWorkflow,
  | 'enabled'
  | 'owner_id'
  | 'access_control'
  | 'workflowUid'
  | 'definition'
  | 'managed'
  | 'run_as_owner'
  | 'run_as_activation_id'
> & { spaceId?: string };

/** How many workflows {@link WorkflowRepository.getWorkflowStatuses} reads in one request. */
export const WORKFLOW_STATUSES_CHUNK_SIZE = 1000;

/**
 * Whether a workflow exists in the space it was asked for, as far as one read could tell.
 * A soft-deleted workflow is `missing`. `unknown` means the read failed, and says nothing about
 * the workflow.
 */
export type WorkflowStatus =
  | { status: 'present'; name?: string }
  | { status: 'missing' }
  | { status: 'unknown' };

export class WorkflowRepository {
  private options: WorkflowRepositoryOptions;

  constructor(params: WorkflowRepositoryParams) {
    this.options = { ...params, indexName: params.indexName || WORKFLOW_INDEX_NAME };
  }

  /**
   * Get a workflow by ID and space ID
   */
  async getWorkflow(
    workflowId: string,
    spaceId: string,
    options?: WorkflowLookupOptions & { includeDeleted?: boolean; signal?: AbortSignal }
  ): Promise<(EsWorkflow & { spaceId?: string }) | null> {
    try {
      const { must, must_not } = buildWorkflowFilters({
        ids: [workflowId],
        space: {
          id: spaceId,
          includeGlobal: options?.includeGlobal ?? false,
        },
        deleted: options?.includeDeleted ? 'all' : 'not_deleted',
        managed: options?.managedFilter,
      });

      const query: estypes.SearchRequest = {
        index: this.options.indexName,
        allow_partial_search_results: false,
        query: {
          bool: {
            must,
            must_not,
          },
        },
        size: 1,
        track_total_hits: false,
      };
      const response = options?.signal
        ? await this.options.esClient.search(query, { signal: options.signal })
        : await this.options.esClient.search(query);

      if (response.timed_out || response._shards.failed > 0) {
        throw new Error('Could not load workflow access from incomplete search results.');
      }
      if (response.hits.hits.length === 0) {
        return null;
      }

      const document = response.hits.hits[0];
      if (!document._source) {
        return null;
      }

      // Map index _source → EsWorkflow (read created_at / updated_at; EsWorkflow uses createdAt / lastUpdatedAt).
      const source = document._source as Record<string, unknown>;
      const accessControl = storedWorkflowAccessControlSchema.parse(source.access_control);
      const managed = typeof source.managed === 'boolean' ? (source.managed as boolean) : undefined;
      const managedBy = typeof source.managedBy === 'string' ? source.managedBy : undefined;
      const billable = typeof source.billable === 'boolean' ? source.billable : undefined;
      const originManagedWorkflowId =
        typeof source.originManagedWorkflowId === 'string'
          ? source.originManagedWorkflowId
          : undefined;
      const managedVersion =
        typeof source.managedVersion === 'number' ? source.managedVersion : undefined;
      const managedTemplateValues =
        source.managedTemplateValues && typeof source.managedTemplateValues === 'object'
          ? (source.managedTemplateValues as Record<string, unknown>)
          : undefined;
      const workflowUid = typeof source.workflowUid === 'string' ? source.workflowUid : undefined;
      return {
        id: workflowId,
        ...(typeof source.spaceId === 'string' ? { spaceId: source.spaceId } : {}),
        ...(source.owner_id ? { owner_id: source.owner_id as string } : {}),
        ...(source.run_as_owner
          ? { run_as_owner: runAsOwnerSchema.parse(source.run_as_owner) }
          : {}),
        ...(typeof source.run_as_activation_id === 'string'
          ? { run_as_activation_id: source.run_as_activation_id }
          : {}),
        ...(accessControl ? { access_control: accessControl } : {}),
        name: source.name as string,
        description: source.description as string | undefined,
        enabled: source.enabled as boolean,
        tags: (source.tags as string[] | undefined) || [],
        valid: source.valid as boolean,
        createdAt: new Date(source.created_at as string),
        createdBy: source.createdBy as string,
        lastUpdatedAt: new Date(source.updated_at as string),
        lastUpdatedBy: source.lastUpdatedBy as string,
        definition: source.definition as EsWorkflow['definition'],
        deleted_at: source.deleted_at ? new Date(source.deleted_at as string) : null,
        yaml: source.yaml as string,
        ...(managed !== undefined ? { managed } : {}),
        ...(managedBy !== undefined ? { managedBy } : {}),
        ...(billable !== undefined ? { billable } : {}),
        ...(originManagedWorkflowId !== undefined ? { originManagedWorkflowId } : {}),
        ...(managedVersion !== undefined ? { managedVersion } : {}),
        ...(managedTemplateValues !== undefined ? { managedTemplateValues } : {}),
        ...parseTemplateOriginFields(source),
        ...(workflowUid !== undefined ? { workflowUid } : {}),
        ...pickWorkflowDocumentVersion(source),
      };
    } catch (error) {
      if (error.statusCode === 404) {
        return null;
      }
      this.options.logger.error(`Failed to get workflow ${workflowId}: ${error}`);
      throw error;
    }
  }

  /**
   * Check if a workflow is enabled by ID and space ID
   */
  async isWorkflowEnabled(
    workflowId: string,
    spaceId: string,
    options?: WorkflowLookupOptions
  ): Promise<boolean> {
    const map = await this.areWorkflowsEnabled([{ workflowId, spaceId }], options);
    return map.get(`${spaceId}:${workflowId}`) ?? false;
  }

  /** Reads the enabled state from the translog after an execution becomes searchable. */
  async isWorkflowEnabledRealtime(workflowId: string, spaceId: string): Promise<boolean> {
    try {
      const response = await this.options.esClient.get<{
        enabled?: boolean;
        spaceId?: string;
        deleted_at?: string | null;
      }>({
        index: this.options.indexName,
        id: workflowId,
        _source_includes: ['enabled', 'spaceId', 'deleted_at'],
        realtime: true,
      });
      const source = response._source;
      return source?.spaceId === spaceId && source.enabled === true && !source.deleted_at;
    } catch (error) {
      if (error.statusCode === 404) return false;
      throw error;
    }
  }

  /** Whether the workflow is stored in the global space. Reads from the translog. */
  async isGlobalWorkflowRealtime(workflowId: string): Promise<boolean> {
    try {
      const response = await this.options.esClient.get<{ spaceId?: string }>({
        index: this.options.indexName,
        id: workflowId,
        _source_includes: ['spaceId'],
        realtime: true,
      });
      return response._source?.spaceId === GLOBAL_WORKFLOW_SPACE_ID;
    } catch (error) {
      if (error.statusCode === 404) return false;
      throw error;
    }
  }

  /** Checks managed child eligibility in the execution space or global catalog without comparing revisions. */
  async isManagedChildAdmissibleRealtime(workflowId: string, spaceId: string): Promise<boolean> {
    try {
      const response = await this.options.esClient.get<{
        enabled?: boolean;
        spaceId?: string;
        managed?: boolean;
        valid?: boolean;
        deleted_at?: string | null;
      }>({
        index: this.options.indexName,
        id: workflowId,
        _source_includes: ['enabled', 'spaceId', 'managed', 'valid', 'deleted_at'],
        realtime: true,
      });
      const source = response._source;
      return Boolean(
        source &&
        (source.spaceId === spaceId || source.spaceId === GLOBAL_WORKFLOW_SPACE_ID) &&
        source.enabled === true &&
        source.managed === true &&
        source.valid === true &&
        !source.deleted_at
      );
    } catch (error) {
      if (error.statusCode === 404) return false;
      throw error;
    }
  }

  /**
   * Bulk-check whether the given (workflowId, spaceId) pairs refer to enabled,
   * non-soft-deleted workflows. Runs a single `_search` fetching only the
   * `enabled` field across all requested ids.
   *
   * When `options.includeGlobal` is `true`, a workflow stored in the global
   * space (`*`) is considered visible for each requested space and contributes
   * to that `${spaceId}:${workflowId}` result.
   *
   * The returned map is keyed by `${spaceId}:${workflowId}`. Missing docs and
   * soft-deleted docs (`deleted_at` present) resolve to `false`.
   */
  async areWorkflowsEnabled(
    refs: Array<{ workflowId: string; spaceId: string }>,
    options?: WorkflowLookupOptions
  ): Promise<Map<string, boolean>> {
    const states = await this.getWorkflowExecutionStates(refs, {
      ...options,
      enabledOnly: true,
    });
    return new Map([...states].map(([key, state]) => [key, state.enabled]));
  }

  /** Loads access and the saved definition and identity together, treating missing/deleted workflows as disabled. */
  async getWorkflowExecutionStates(
    refs: Array<{ workflowId: string; spaceId: string }>,
    options?: WorkflowLookupOptions & { enabledOnly?: boolean }
  ): Promise<Map<string, ExecutionState>> {
    const result = new Map<string, ExecutionState>();
    if (refs.length === 0) {
      return result;
    }

    const uniqueKeys = new Set<string>();
    const bySpace = new Map<string, Set<string>>();
    for (const { workflowId, spaceId } of refs) {
      const key = `${spaceId}:${workflowId}`;
      if (!uniqueKeys.has(key)) {
        uniqueKeys.add(key);
        let ids = bySpace.get(spaceId);
        if (!ids) {
          ids = new Set<string>();
          bySpace.set(spaceId, ids);
        }
        ids.add(workflowId);
      }
    }

    const should = Array.from(bySpace.entries()).map(([spaceId, ids]) => {
      const filter = buildWorkflowFilters({
        ids: Array.from(ids),
        space: {
          id: spaceId,
          includeGlobal: options?.includeGlobal ?? false,
        },
        managed: options?.managedFilter,
      });

      return {
        bool: filter,
      };
    });

    try {
      const response = await this.options.esClient.search<ExecutionState>({
        index: this.options.indexName,
        _source: options?.enabledOnly
          ? ['enabled', 'spaceId']
          : [
              'enabled',
              'spaceId',
              'owner_id',
              'access_control',
              'workflowUid',
              'definition',
              'managed',
              'run_as_owner',
              'run_as_activation_id',
            ],
        allow_partial_search_results: false,
        size: uniqueKeys.size,
        track_total_hits: false,
        query: {
          bool: {
            should,
            minimum_should_match: 1,
            ...buildWorkflowFilters({ deleted: 'not_deleted' }),
          },
        },
      });

      if (response.timed_out || response._shards.failed > 0) {
        throw new Error('Could not load workflow access from incomplete search results.');
      }
      const requestedSpacesByWorkflowId = refs.reduce<Map<string, Set<string>>>((acc, ref) => {
        const existing = acc.get(ref.workflowId) ?? new Set<string>();
        existing.add(ref.spaceId);
        acc.set(ref.workflowId, existing);
        return acc;
      }, new Map<string, Set<string>>());

      for (const hit of response.hits.hits) {
        const source = hit._source;
        if (source) {
          const workflowUid =
            typeof source.workflowUid === 'string' ? source.workflowUid : undefined;
          const owner =
            source.run_as_owner === undefined
              ? undefined
              : runAsOwnerSchema.safeParse(source.run_as_owner);
          if (owner && !owner.success) {
            this.options.logger.warn(`Invalid Run as owner metadata for workflow ${hit._id}`);
          }
          const state = {
            enabled: source.enabled ?? false,
            spaceId: source.spaceId,
            definition: source.definition,
            managed: source.managed,
            run_as_owner: owner?.data,
            run_as_activation_id:
              typeof source.run_as_activation_id === 'string'
                ? source.run_as_activation_id
                : undefined,
            owner_id: source.owner_id,
            access_control: storedWorkflowAccessControlSchema.parse(source.access_control),
            ...(workflowUid ? { workflowUid } : {}),
          };
          if (source.spaceId === GLOBAL_WORKFLOW_SPACE_ID && options?.includeGlobal) {
            const requestedSpaces = requestedSpacesByWorkflowId.get(hit._id ?? '');
            requestedSpaces?.forEach((requestedSpaceId) => {
              result.set(`${requestedSpaceId}:${hit._id}`, state);
            });
          } else {
            const key = `${source.spaceId}:${hit._id}`;
            result.set(key, state);
          }
        }
      }
    } catch (error) {
      if (error.statusCode === 404) {
        return result;
      }
      this.options.logger.error(`Failed to bulk-check workflow enabled flags: ${error}`);
      throw error;
    }

    for (const key of uniqueKeys) {
      if (!result.has(key)) {
        result.set(key, { enabled: false });
      }
    }

    return result;
  }

  /**
   * Reads whether each workflow exists in the space it was asked for, keyed by
   * `${spaceId}:${workflowId}`, with an entry for every ref. Global workflows cannot be bound to a
   * service account, so a ref whose ID points at a global workflow is `missing`.
   *
   * - `present`: the workflow is in that space and not soft-deleted.
   * - `missing`: the read found no document with that ID, found it in another space, or found it
   *   soft-deleted.
   * - `unknown`: the document or its chunk could not be read, or the index does not exist. A
   *   missing index can mean the index is being restored, so it is not taken as proof that the
   *   workflows are gone.
   *
   * Reads the workflows by ID in chunks of {@link WORKFLOW_STATUSES_CHUNK_SIZE}, one after another.
   * A failed chunk makes only its own workflows `unknown`. Throws once `signal` is aborted.
   */
  async getWorkflowStatuses(
    refs: ReadonlyArray<{ workflowId: string; spaceId: string }>,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<Map<string, WorkflowStatus>> {
    const result = new Map<string, WorkflowStatus>();
    const spacesById = new Map<string, Set<string>>();
    for (const { workflowId, spaceId } of refs) {
      spacesById.set(workflowId, (spacesById.get(workflowId) ?? new Set()).add(spaceId));
    }

    const setForId = (workflowId: string, toStatus: (spaceId: string) => WorkflowStatus) => {
      for (const spaceId of spacesById.get(workflowId) ?? []) {
        result.set(`${spaceId}:${workflowId}`, toStatus(spaceId));
      }
    };

    const ids = [...spacesById.keys()];
    for (let start = 0; start < ids.length; start += WORKFLOW_STATUSES_CHUNK_SIZE) {
      signal?.throwIfAborted();
      const chunk = ids.slice(start, start + WORKFLOW_STATUSES_CHUNK_SIZE);
      const statuses = await this.readWorkflowStatusChunk(chunk, signal);
      // A document the response leaves out has no evidence about it either way.
      chunk.forEach((workflowId) =>
        setForId(workflowId, statuses.get(workflowId) ?? (() => ({ status: 'unknown' })))
      );
    }

    return result;
  }

  /**
   * Reads one chunk for {@link getWorkflowStatuses}, and returns, for each workflow ID the
   * response answered, the status of that ID in a given space. A failed request answers every ID
   * `unknown`, unless `signal` was aborted, which throws.
   */
  private async readWorkflowStatusChunk(
    chunk: string[],
    signal: AbortSignal | undefined
  ): Promise<Map<string, (spaceId: string) => WorkflowStatus>> {
    const statuses = new Map<string, (spaceId: string) => WorkflowStatus>();
    const unknown = (): WorkflowStatus => ({ status: 'unknown' });

    let response;
    try {
      response = await this.options.esClient.mget<
        Pick<EsWorkflow, 'name'> & { spaceId?: string; deleted_at?: string | null }
      >(
        {
          index: this.options.indexName,
          ids: chunk,
          _source_includes: ['name', 'spaceId', 'deleted_at'],
        },
        { signal }
      );
    } catch (error) {
      signal?.throwIfAborted();
      this.options.logger.warn(
        `Could not read ${chunk.length} workflow(s) to check whether they exist: ${error}`
      );
      chunk.forEach((workflowId) => statuses.set(workflowId, unknown));
      return statuses;
    }

    for (const doc of response.docs) {
      const found = 'error' in doc ? undefined : doc.found;
      const source = !('error' in doc) && doc.found ? doc._source : undefined;
      if (found === false) {
        statuses.set(doc._id, () => ({ status: 'missing' }));
      } else if (typeof source?.spaceId !== 'string') {
        // A read error, or a document without a space, says nothing about the workflow.
        statuses.set(doc._id, unknown);
      } else {
        const { spaceId: storedSpaceId, deleted_at: deletedAt, name } = source;
        statuses.set(doc._id, (spaceId) => {
          // A soft-deleted workflow never runs. A bulk overwrite can revive it, but that write
          // goes through `withWorkflowBindingChange`, which checks `manage_security` and binds
          // again, so the old binding is not needed.
          if (spaceId !== storedSpaceId || deletedAt) {
            return { status: 'missing' };
          }
          return typeof name === 'string' ? { status: 'present', name } : { status: 'present' };
        });
      }
    }

    return statuses;
  }

  /**
   * Returns all enabled, non-deleted workflows in the space that are subscribed to the given trigger type.
   * Uses PIT-based pagination to handle large result sets.
   */
  async getWorkflowsSubscribedToTrigger(
    triggerId: string,
    spaceId: string
  ): Promise<WorkflowDetailDto[]> {
    const pageSize = 1000;
    const MAX_PAGES = 50;
    const keepAlive = '1m';
    const sort: estypes.Sort = [{ updated_at: { order: 'desc' } }, '_shard_doc'];
    const workflowFilters = buildWorkflowFilters({
      space: { id: spaceId, includeGlobal: true },
      deleted: 'not_deleted',
    });
    const query = {
      bool: {
        must: [
          ...workflowFilters.must,
          { term: { enabled: true } },
          { term: { triggerTypes: triggerId } },
        ],
        must_not: workflowFilters.must_not,
      },
    };
    const _source = [
      'name',
      'description',
      'enabled',
      'yaml',
      'definition',
      'createdBy',
      'lastUpdatedBy',
      'valid',
      'created_at',
      'updated_at',
      'managed',
      'managedBy',
      'originManagedWorkflowId',
      'managedVersion',
      'templateSlug',
      'templateVersion',
      'templateOrigin',
      'workflowUid',
      'run_as_owner',
      'version',
    ];

    const pitResponse = await this.options.esClient.openPointInTime({
      index: this.options.indexName,
      keep_alive: keepAlive,
      ignore_unavailable: true,
    });
    const pitId = pitResponse.id;

    try {
      const allHits: Array<{ _id: string; _source: Record<string, unknown> }> = [];
      let searchAfter: estypes.SearchHit['sort'] | undefined;
      let hasMore = true;
      let pageCount = 0;

      while (hasMore && pageCount < MAX_PAGES) {
        pageCount++;
        const searchResponse = await this.options.esClient.search({
          pit: { id: pitId, keep_alive: keepAlive },
          size: pageSize,
          _source,
          query,
          sort,
          ...(searchAfter ? { search_after: searchAfter } : {}),
        });

        const hits = searchResponse.hits.hits;
        for (const hit of hits) {
          if (hit._source && hit._id) {
            allHits.push({ _id: hit._id, _source: hit._source as Record<string, unknown> });
          }
        }

        hasMore = hits.length >= pageSize;
        if (hasMore) {
          const lastHit = hits[hits.length - 1];
          if (!lastHit.sort) {
            throw new Error(
              `Missing sort value on last hit (required for search_after). Last hit: ${JSON.stringify(
                lastHit
              )}`
            );
          }
          searchAfter = lastHit.sort;
        }
      }

      if (hasMore && pageCount >= MAX_PAGES) {
        this.options.logger.warn(
          `getWorkflowsSubscribedToTrigger truncated at ${MAX_PAGES} pages (${
            pageCount * pageSize
          } workflows) for trigger ${triggerId} in space ${spaceId}`
        );
      }

      return allHits.map(({ _id, _source: source }) => ({
        id: _id,
        ...(source.run_as_owner
          ? { run_as_owner: runAsOwnerSchema.parse(source.run_as_owner) }
          : {}),
        name: source.name as string,
        description: source.description as string | undefined,
        enabled: source.enabled as boolean,
        yaml: source.yaml as string,
        definition: source.definition as WorkflowDetailDto['definition'],
        createdBy: source.createdBy as string,
        lastUpdatedBy: source.lastUpdatedBy as string,
        valid: source.valid as boolean,
        createdAt: source.created_at as string,
        lastUpdatedAt: source.updated_at as string,
        ...(source.managed === true ? { managed: true } : {}),
        ...(typeof source.managedBy === 'string' ? { managedBy: source.managedBy } : {}),
        ...(typeof source.originManagedWorkflowId === 'string'
          ? { originManagedWorkflowId: source.originManagedWorkflowId }
          : {}),
        ...(typeof source.managedVersion === 'number'
          ? { managedVersion: source.managedVersion }
          : {}),
        ...parseTemplateOriginFields(source),
        ...(typeof source.workflowUid === 'string' ? { workflowUid: source.workflowUid } : {}),
        ...pickWorkflowDocumentVersion(source),
      }));
    } finally {
      try {
        await this.options.esClient.closePointInTime({ id: pitId });
      } catch (closeErr) {
        this.options.logger.warn(`Failed to close PIT ${pitId}: ${closeErr}`);
      }
    }
  }
}
