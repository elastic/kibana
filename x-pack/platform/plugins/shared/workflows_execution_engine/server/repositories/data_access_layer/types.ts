/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { CoreSetup, CoreStart, Logger } from '@kbn/core/server';

import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import type { ExecutionsIoClient } from './implementations/executions_io/executions_io_data_client';

/** Backing store for execution documents. */
export type ExecutionStorageSource = 'plain_index' | 'data_stream';

/** Search body without index — DAL resolves the target. */
export type ExecutionsSearchRequest = Omit<estypes.SearchRequest, 'index'>;

/** Count body without index — DAL resolves the target. */
export type ExecutionsCountRequest = Omit<estypes.CountRequest, 'index'>;

/** Delete-by-query body without index — DAL resolves the target. */
export type ExecutionsDeleteByQueryRequest = Omit<estypes.DeleteByQueryRequest, 'index'>;

/** Partial document with required id. */
export type UpsertDocument<TDoc extends { id: string }> = Partial<TDoc> & { id: string };

export interface CreateDataClientDeps {
  source: ExecutionStorageSource;
  dataRetention: string;
  logger: Logger;
}

/** A top-level field of the execution document, or a dotted path under one (e.g. `context.foo`). */
export type ExecutionSourceProjectionField<TExecution extends { id: string }> =
  | Extract<keyof TExecution, string>
  | `${Extract<keyof TExecution, string>}.${string}`;

export interface GetExecutionsByIdsOptions<TExecution extends { id: string }> {
  sourceIncludes?: ExecutionSourceProjectionField<TExecution>[];
  sourceExcludes?: ExecutionSourceProjectionField<TExecution>[];
}

export interface DocumentVersionFields {
  index: string;
  seqNo?: number;
  primaryTerm?: number;
}

export interface GetExecutionByIdsItem<TExecution> extends DocumentVersionFields {
  document: TExecution;
}

export interface GetExecutionsByIdsResponse<TExecution> {
  items: GetExecutionByIdsItem<TExecution>[];
  missing: string[];
}

export interface ReadonlyDataClient<TExecution extends { id: string }> {
  /**
   * Searches for execution documents matching the given query.
   * Throws on storage errors (connection failures, query errors, etc.).
   */
  search(request: ExecutionsSearchRequest): Promise<estypes.SearchResponse<TExecution>>;

  /**
   * Returns the count of execution documents matching the given query.
   * Throws on storage errors.
   */
  count(request: ExecutionsCountRequest): Promise<estypes.CountResponse>;

  /**
   * Fetches execution documents by their IDs (real-time, O(1) per doc).
   * Found docs are returned in `items`; IDs with no matching document appear
   * in `missing`. Never throws for missing docs — use `missing` to detect them.
   * Throws on storage errors.
   */
  getByIds(
    ids: string[],
    options?: GetExecutionsByIdsOptions<TExecution>
  ): Promise<GetExecutionsByIdsResponse<TExecution>>;
}

export interface WritableDataClient<TExecution extends { id: string }> {
  /**
   * Writes multiple execution documents in a single request (create/update/upsert).
   * Response `items` length and order always match the request (1:1 alignment).
   * Per-document errors are surfaced in `items[i].error` rather than thrown;
   * check `response.errors` to detect any failures.
   * Throws on storage errors.
   */
  bulk(request: BulkRequestOptions<TExecution>): Promise<BulkResponse>;

  /**
   * Deletes all execution documents matching the given query.
   * Throws on storage errors.
   */
  deleteByQuery(request: ExecutionsDeleteByQueryRequest): Promise<estypes.DeleteByQueryResponse>;

  /**
   * Makes all writes so far visible to search, delete-by-query, and count.
   * Throws on storage errors.
   */
  refresh(): Promise<void>;
}

export type DataClient<TExecution extends { id: string }> = ReadonlyDataClient<TExecution> &
  WritableDataClient<TExecution>;

export type WorkflowExecutionsDataClient = DataClient<EsWorkflowExecution>;
export type StepExecutionsDataClient = DataClient<EsWorkflowStepExecution>;

/** Lifecycle and factory for one execution entity (workflow, step, or IO). */
export interface EntityLifecycle<TClient> {
  initSetup: (coreSetup: CoreSetup) => Promise<void>;
  initStart: (coreStart: CoreStart) => Promise<void>;
  stop: () => Promise<void>;
  createClient: () => TClient;
}

/** Assembled workflow, step, and IO access. Implemented by `DeferredDataClientBundle`. */
export interface DataClientBundle {
  initSetup: (coreSetup: CoreSetup) => Promise<void>;
  initStart: (coreStart: CoreStart) => Promise<void>;
  stop: () => Promise<void>;
  createWorkflowDataClient: () => WorkflowExecutionsDataClient;
  createStepDataClient: () => StepExecutionsDataClient;
  createIoDataClient: () => ExecutionsIoClient;
}

export type WorkflowExecutionsSearchRequest = ExecutionsSearchRequest;
export type StepExecutionsSearchRequest = ExecutionsSearchRequest;

export type WorkflowExecutionsCountRequest = ExecutionsCountRequest;
export type StepExecutionsCountRequest = ExecutionsCountRequest;

export type WorkflowExecutionsDeleteByQueryRequest = ExecutionsDeleteByQueryRequest;
export type StepExecutionsDeleteByQueryRequest = ExecutionsDeleteByQueryRequest;

export type WorkflowExecutionUpsertDocument = UpsertDocument<EsWorkflowExecution>;
export type StepExecutionUpsertDocument = UpsertDocument<EsWorkflowStepExecution>;

export type WorkflowExecutionSourceProjectionField =
  ExecutionSourceProjectionField<EsWorkflowExecution>;
export type StepExecutionSourceProjectionField =
  ExecutionSourceProjectionField<EsWorkflowStepExecution>;

export type GetWorkflowExecutionsByIdsOptions = GetExecutionsByIdsOptions<EsWorkflowExecution>;
export type GetStepExecutionsByIdsOptions = GetExecutionsByIdsOptions<EsWorkflowStepExecution>;

interface BulkPlainItemBase<TDocument extends { id: string }> {
  document: Partial<TDocument> & { id: string };
  index?: string;
  seqNo?: number;
  primaryTerm?: number;
  documentId?: never;
  sourceFields?: never;
  updater?: never;
}

export interface BulkCreateItem<
  TDocument extends { id: string },
> extends BulkPlainItemBase<TDocument> {
  operation: 'create';
}

export interface BulkUpdateOrUpsertItem<
  TDocument extends { id: string },
> extends BulkPlainItemBase<TDocument> {
  operation: 'update' | 'upsert';
  retryOnConflict?: number;
}

export type BulkPlainItem<TDocument extends { id: string }> =
  | BulkCreateItem<TDocument>
  | BulkUpdateOrUpsertItem<TDocument>;

export interface BulkUpdaterItem<
  TDocument extends { id: string },
  K extends keyof TDocument & string = keyof TDocument & string,
> {
  document?: never;
  operation: 'update';
  documentId: string;
  retryOnConflict?: number;
  sourceFields: readonly K[];
  updater: (current: Pick<TDocument, K>) => Partial<TDocument> | 'noop';
}

export function isBulkUpdaterItem<TDocument extends { id: string }>(
  item: BulkItem<TDocument>
): item is BulkUpdaterItem<TDocument> {
  return 'updater' in item;
}

/** Preserves `K` at array boundaries where `BulkItem` union inference would widen it. */
export function bulkUpdaterItem<
  TDocument extends { id: string },
  K extends keyof TDocument & string,
>(item: BulkUpdaterItem<TDocument, K>): BulkUpdaterItem<TDocument, K> {
  return item;
}

export type BulkItem<TDocument extends { id: string }> =
  | BulkPlainItem<TDocument>
  | BulkUpdaterItem<TDocument>;

export interface BulkRequestOptions<TDocument extends { id: string }> {
  refresh?: boolean | 'wait_for';
  items: BulkItem<TDocument>[];
}

export type BulkItemResult = 'created' | 'updated' | 'noop';

/** Per-document outcome aligned with ES bulk item fields (update/index/create). */
export interface BulkItemResponse extends DocumentVersionFields {
  id: string;
  error?: estypes.ErrorCause;
  result?: BulkItemResult;
}

/** Always bulk-shaped: `items.length ===` normalized document count, input order preserved. */
export interface BulkResponse {
  items: BulkItemResponse[];
  errors: boolean;
}
