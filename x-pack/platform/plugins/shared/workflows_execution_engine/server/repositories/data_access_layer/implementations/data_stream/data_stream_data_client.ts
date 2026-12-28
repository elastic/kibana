/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import { REALTIME_BACKING_INDEX_WINDOW } from './constants';
import type { DataStreamMetadataManager } from './data_stream_metadata_manager';
import type { DocumentVersionManager } from './document_version_manager';

import type { SharedBulkItem } from '../../lib/bulk/shared_bulk';
import { sharedBulk } from '../../lib/bulk/shared_bulk';
import {
  blocksConfirmedMiss,
  incompleteReadError,
  searchCompleted,
} from '../../lib/read_completeness';
import { attachExecutionIoIdsToHits, withExecutionIoIds } from '../../lib/with_execution_io_ids';
import type {
  BulkItemResponse,
  BulkPlainItem,
  BulkRequestOptions,
  BulkResponse,
  BulkUpdaterItem,
  DataClient,
  DocumentVersionFields,
  ExecutionsCountRequest,
  ExecutionsDeleteByQueryRequest,
  ExecutionsSearchRequest,
  GetExecutionByIdsItem,
  GetExecutionsByIdsOptions,
  GetExecutionsByIdsResponse,
} from '../../types';
import { isBulkUpdaterItem } from '../../types';

const isSoftDeleted = (source: object): boolean =>
  (source as { deleted?: unknown }).deleted === true;

export interface DataStreamDataClientDeps<TExecution extends { id: string }> {
  esClient: ElasticsearchClient;
  dataStreamName: string;
  versionManager: DocumentVersionManager;
  metadataManager: DataStreamMetadataManager;
  additionalIndexesToQuery?: string[];
  dateField: keyof TExecution;
  logger: Logger;
  /** Step documents derive inputId and outputId from their id. Workflow documents do not. */
  stampExecutionIoIds?: boolean;
}

export class DataStreamDataClient<
  TExecution extends { id: string },
> implements DataClient<TExecution> {
  private indexesToQuery: string[] = [];
  private readonly additionalIndexesToQuery: string[] = [];

  constructor(private readonly deps: DataStreamDataClientDeps<TExecution>) {
    this.additionalIndexesToQuery = deps.additionalIndexesToQuery ?? [];
    this.indexesToQuery = [this.deps.dataStreamName, ...this.additionalIndexesToQuery];
  }

  private documentWithIoIds(document: TExecution): TExecution {
    return this.deps.stampExecutionIoIds ? withExecutionIoIds(document) : document;
  }

  public async search(
    request: ExecutionsSearchRequest
  ): Promise<estypes.SearchResponse<TExecution>> {
    const searchResponse: estypes.SearchResponse<TExecution> = await this.deps.esClient.search({
      index: this.indexesToQuery,
      ...request,
      query: this.excludeDeleted(request.query),
      ignore_unavailable: true,
    });

    searchResponse.hits.hits.forEach((hit) => {
      if (hit._id && hit._source && hit._seq_no !== undefined && hit._primary_term !== undefined) {
        this.deps.versionManager.setVersion(hit._id, {
          index: hit._index,
          seqNo: hit._seq_no,
          primaryTerm: hit._primary_term,
        });
      }
    });
    return this.deps.stampExecutionIoIds
      ? attachExecutionIoIdsToHits(searchResponse)
      : searchResponse;
  }

  public async count(request: ExecutionsCountRequest): Promise<estypes.CountResponse> {
    return this.deps.esClient.count({
      index: this.indexesToQuery,
      ...request,
      query: this.excludeDeleted(request.query),
      ignore_unavailable: true,
    });
  }

  public async getByIds(
    ids: string[],
    options?: GetExecutionsByIdsOptions<TExecution>
  ): Promise<GetExecutionsByIdsResponse<TExecution>> {
    if (ids.length === 0) {
      return { items: [], missing: [] };
    }

    const cachedVersions = this.deps.versionManager.bulkGetCachedVersions(ids);
    const uncachedIds = ids.filter((id) => !cachedVersions[id]);

    let backingIndexesForFallback: string[] = [];
    if (uncachedIds.length > 0) {
      const { backingIndexes } = await this.deps.metadataManager.getMetaOrLoad();
      backingIndexesForFallback = backingIndexes.slice(-REALTIME_BACKING_INDEX_WINDOW);
    }

    // For uncached ids, add one mget entry per backing index (last two) and
    // dedup by id taking the first found result — docs may have rolled to older indices.
    const mgetDocs: Array<{ _index: string; _id: string }> = [];

    for (const id of ids) {
      const version = cachedVersions[id];
      if (version) {
        mgetDocs.push({ _index: version.index, _id: id });
      } else {
        for (const index of backingIndexesForFallback.concat(this.additionalIndexesToQuery)) {
          mgetDocs.push({ _index: index, _id: id });
        }
      }
    }

    // mget cannot filter, so `deleted` is always read to hide soft-deleted documents.
    const sourceIncludes = options?.sourceIncludes?.length
      ? [...options.sourceIncludes, 'deleted']
      : undefined;
    const sourceExcludes = options?.sourceExcludes?.filter((field) => field !== 'deleted');

    const sourceParams = {
      ...(sourceIncludes ? { _source_includes: sourceIncludes } : {}),
      ...(sourceExcludes?.length ? { _source_excludes: sourceExcludes } : {}),
    };
    const mgetResponse = await this.deps.esClient.mget<TExecution>({
      docs: mgetDocs,
      ...sourceParams,
    });

    const items: Array<GetExecutionByIdsItem<TExecution>> = [];
    const foundIds = new Set<string>();
    const legacyIndexes = new Set(this.additionalIndexesToQuery);
    const unconfirmedIds = new Set<string>();

    const collectMgetDocs = (docs: typeof mgetResponse.docs) => {
      for (const doc of docs) {
        if (!('found' in doc) && blocksConfirmedMiss(doc, legacyIndexes)) {
          unconfirmedIds.add(doc._id);
        }
        if ('found' in doc && doc.found && doc._source && doc._id) {
          const docId = doc._id;
          // Soft-deleted documents are treated as missing.
          if (!isSoftDeleted(doc._source) && !foundIds.has(docId)) {
            foundIds.add(docId);
            items.push({
              document: this.documentWithIoIds({ ...doc._source, id: docId } as TExecution),
              index: doc._index,
              seqNo: doc._seq_no,
              primaryTerm: doc._primary_term,
            });
            if (doc._seq_no !== undefined && doc._primary_term !== undefined) {
              this.deps.versionManager.setVersion(docId, {
                index: doc._index,
                seqNo: doc._seq_no,
                primaryTerm: doc._primary_term,
              });
            }
          }
        }
      }
    };
    collectMgetDocs(mgetResponse.docs);

    // The search fallback cannot see an unrefreshed write, so a new write index must be read here.
    const uncachedMissing = uncachedIds.filter((id) => !foundIds.has(id));
    if (uncachedMissing.length > 0) {
      const unreadIndexes =
        await this.deps.metadataManager.reloadForMissedRead(backingIndexesForFallback);
      if (unreadIndexes.length > 0) {
        const retryResponse = await this.deps.esClient.mget<TExecution>({
          docs: uncachedMissing.flatMap((id) =>
            unreadIndexes.map((index) => ({ _index: index, _id: id }))
          ),
          ...sourceParams,
        });
        collectMgetDocs(retryResponse.docs);
      }
    }

    const mgetMissing = ids.filter((id) => !foundIds.has(id));

    if (mgetMissing.length > 0) {
      const searchResponse = await this.search({
        query: { ids: { values: mgetMissing } },
        size: mgetMissing.length,
        seq_no_primary_term: true,
        _source_includes: options?.sourceIncludes,
        _source_excludes: options?.sourceExcludes,
      });
      if (!searchCompleted(searchResponse)) {
        throw incompleteReadError(mgetMissing);
      }

      for (const hit of searchResponse.hits.hits) {
        if (hit._id && hit._source && !isSoftDeleted(hit._source) && !foundIds.has(hit._id)) {
          foundIds.add(hit._id);
          items.push({
            document: this.documentWithIoIds({ ...hit._source, id: hit._id } as TExecution),
            index: hit._index,
            seqNo: hit._seq_no,
            primaryTerm: hit._primary_term,
          });
        }
      }
    }

    const missing = ids.filter((id) => !foundIds.has(id));
    // An mget error doc is not a miss, even when the search fallback found nothing.
    const unreadable = missing.filter((id) => unconfirmedIds.has(id));
    if (unreadable.length > 0) {
      throw incompleteReadError(unreadable);
    }
    return { items, missing };
  }

  public async bulk(request: BulkRequestOptions<TExecution>): Promise<BulkResponse> {
    const bulkResponse = await this.privateBulk(request);

    bulkResponse.items.forEach((responseItem) => {
      if (
        !responseItem.error &&
        responseItem.seqNo !== undefined &&
        responseItem.primaryTerm !== undefined
      ) {
        this.deps.versionManager.setVersion(responseItem.id, {
          index: responseItem.index,
          seqNo: responseItem.seqNo,
          primaryTerm: responseItem.primaryTerm,
        });
      }
    });

    return bulkResponse;
  }

  public async deleteByQuery(
    request: ExecutionsDeleteByQueryRequest
  ): Promise<estypes.DeleteByQueryResponse> {
    // Data streams support _delete_by_query natively: matching documents are hard-deleted
    // inside their backing indices. The query is intentionally not wrapped in excludeDeleted
    // so tombstones left behind by the former soft-delete purge are removed as well.
    return this.deps.esClient.deleteByQuery({
      ...request,
      index: this.indexesToQuery,
      ignore_unavailable: true,
    });
  }

  // The stream refresh must fail if the stream is missing. Legacy indexes are optional, so a
  // missing one is ignored; otherwise a purge retry would keep seeing a stale version.
  public async refresh(): Promise<void> {
    await this.deps.esClient.indices.refresh({ index: this.deps.dataStreamName });
    if (this.additionalIndexesToQuery.length > 0) {
      await this.deps.esClient.indices.refresh({
        index: this.additionalIndexesToQuery,
        ignore_unavailable: true,
      });
    }
  }

  // Soft-deleted documents must not be visible to readers.
  private excludeDeleted(query?: estypes.QueryDslQueryContainer): estypes.QueryDslQueryContainer {
    return {
      bool: {
        ...(query ? { must: [query] } : {}),
        must_not: [{ term: { deleted: true } }],
      },
    };
  }

  private async privateBulk(request: BulkRequestOptions<TExecution>): Promise<BulkResponse> {
    if (request.items.length === 0) {
      return { items: [], errors: false };
    }

    const { backingIndexes } = await this.deps.metadataManager.getMetaOrLoad();
    const fallbackIndexes = backingIndexes
      .slice(-REALTIME_BACKING_INDEX_WINDOW)
      .concat(this.additionalIndexesToQuery);

    const result = new Array<BulkItemResponse>(request.items.length);
    let hasErrors = false;

    const plainItemsWithIndex: Array<{ item: BulkPlainItem<TExecution>; requestIndex: number }> =
      [];
    const updaterItemsWithIndex: Array<{
      item: BulkUpdaterItem<TExecution>;
      requestIndex: number;
    }> = [];

    for (let i = 0; i < request.items.length; i++) {
      const item = request.items[i];
      if (isBulkUpdaterItem(item)) {
        updaterItemsWithIndex.push({ item, requestIndex: i });
      } else {
        plainItemsWithIndex.push({ item, requestIndex: i });
      }
    }

    // Resolve data-stream-specific backing index, seqNo, and @timestamp for plain items.
    const { sendable, preFailed } =
      plainItemsWithIndex.length > 0
        ? await this.resolveBulkItemVersions(plainItemsWithIndex.map(({ item }) => item))
        : { sendable: [], preFailed: [] };

    preFailed.forEach(({ id, originalIndex, error }) => {
      result[plainItemsWithIndex[originalIndex].requestIndex] = { id, index: '', error };
      hasErrors = true;
    });

    // Merge resolved plain items and raw updater items for a single sharedBulk call.
    // sharedBulk handles the updater mget+callback+OCC flow internally.
    const mergedItems = [
      ...sendable.map(({ item }) => item),
      ...updaterItemsWithIndex.map(({ item }) => item),
    ];
    const mergedRequestIndexes = [
      ...sendable.map(({ originalIndex }) => plainItemsWithIndex[originalIndex].requestIndex),
      ...updaterItemsWithIndex.map(({ requestIndex }) => requestIndex),
    ];

    if (mergedItems.length > 0) {
      const bulkResponse = await sharedBulk({
        esClient: this.deps.esClient,
        request: { ...request, items: mergedItems },
        logger: this.deps.logger,
        fallbackIndexes,
        searchFallbackIndexes: this.indexesToQuery,
      });

      bulkResponse.items.forEach((responseItem, idx) => {
        result[mergedRequestIndexes[idx]] = responseItem;
        hasErrors = hasErrors || !!responseItem.error;
      });
    }

    const errors = await this.retryConflictingUpserts({
      request,
      result,
      hasErrors,
      fallbackIndexes,
    });

    return { items: result, errors };
  }

  // Upserts rewritten to create can 409 if the doc already exists. Retry those
  // as updates against the backing index named on the conflict.
  private async retryConflictingUpserts(params: {
    request: BulkRequestOptions<TExecution>;
    result: Array<BulkItemResponse>;
    hasErrors: boolean;
    fallbackIndexes: string[];
  }): Promise<boolean> {
    const { request, result, fallbackIndexes } = params;

    const upserts = new Map<string, BulkPlainItem<TExecution>>(
      request.items
        .filter(
          (item): item is BulkPlainItem<TExecution> =>
            item.operation === 'upsert' && !!item.document
        )
        .map((item) => [item.document.id, item])
    );
    if (upserts.size === 0) {
      return params.hasErrors;
    }

    const conflicted: Array<{
      requestIndex: number;
      item: BulkPlainItem<TExecution>;
    }> = [];

    result.forEach((responseItem, requestIndex) => {
      const upsert = upserts.get(responseItem.id);
      if (upsert && responseItem.error?.type === 'version_conflict_engine_exception') {
        conflicted.push({
          requestIndex,
          item: {
            ...upsert,
            operation: 'update',
            index: responseItem.index,
            retryOnConflict: 3, // Retry 3 times on conflict to ensure the document is updated.
          },
        });
      }
    });

    if (conflicted.length === 0) {
      return params.hasErrors;
    }

    const retryResponse = await sharedBulk({
      esClient: this.deps.esClient,
      request: { ...request, items: conflicted.map(({ item }) => item) },
      logger: this.deps.logger,
      fallbackIndexes,
      searchFallbackIndexes: this.indexesToQuery,
    });

    retryResponse.items.forEach((responseItem, idx) => {
      result[conflicted[idx].requestIndex] = responseItem;
    });
    return result.some((item) => !!item?.error);
  }

  // A caller-supplied seqNo/primaryTerm is compare-and-set and always wins. Otherwise the cached
  // version is used as CAS only when the item does not ask for retry_on_conflict, because ES
  // ignores retry_on_conflict when if_seq_no is present.
  private resolveWriteTarget(
    item: BulkPlainItem<TExecution>,
    version: Required<DocumentVersionFields>
  ): DocumentVersionFields {
    const index = item.index ?? version.index;

    if (item.seqNo !== undefined) {
      return { index, seqNo: item.seqNo, primaryTerm: item.primaryTerm };
    }
    if (item.operation !== 'create' && item.retryOnConflict !== undefined) {
      return { index };
    }
    return { index, seqNo: version.seqNo, primaryTerm: version.primaryTerm };
  }

  // Classifies plain items into sendable or preFailed, resolves the backing-index +
  // seqNo + primaryTerm required by data streams for CAS writes, and injects @timestamp
  // into creates and upserts that may become creates.
  //
  // originalIndex in both output arrays is the position of the item within `items`,
  // NOT a position in request.items — callers must map through plainItemsWithIndex.
  private async resolveBulkItemVersions(items: BulkPlainItem<TExecution>[]): Promise<{
    sendable: Array<{ item: SharedBulkItem<TExecution>; originalIndex: number }>;
    preFailed: Array<{ id: string; originalIndex: number; error: estypes.ErrorCause }>;
  }> {
    const sendable: Array<{ item: SharedBulkItem<TExecution>; originalIndex: number }> = [];
    const preFailed: Array<{ id: string; originalIndex: number; error: estypes.ErrorCause }> = [];
    const pendingIndexes: number[] = [];

    // DataStream requires @timestamp on create. Copy it from the date field when that
    // field is present. A plain create without the date field is rejected above.
    const withTimestamp = (item: BulkPlainItem<TExecution>): BulkPlainItem<TExecution> => {
      if (!this.deps.dateField) return item;
      const ts = item.document[this.deps.dateField];
      if (typeof ts !== 'string') return item;
      return { ...item, document: { ...item.document, '@timestamp': ts } };
    };

    for (let i = 0; i < items.length; i++) {
      const item = items[i];

      if (item.operation === 'create') {
        if (this.deps.dateField && typeof item.document[this.deps.dateField] !== 'string') {
          preFailed.push({
            id: item.document.id,
            originalIndex: i,
            error: {
              type: 'illegal_argument_exception',
              reason: `data stream requires field '${String(
                this.deps.dateField
              )}' to be set on create`,
            },
          });
        } else {
          sendable.push({
            item: { ...withTimestamp(item), index: this.deps.dataStreamName },
            originalIndex: i,
          });
        }
      } else {
        // update and upsert: version must be resolved before sending.
        pendingIndexes.push(i);
      }
    }

    if (pendingIndexes.length > 0) {
      // Several items may target the same id; each keeps its own slot in the response.
      const uniqueIds = Array.from(new Set(pendingIndexes.map((i) => items[i].document.id)));
      const { versions, confirmedMissing } =
        await this.deps.versionManager.bulkGetVersions(uniqueIds);

      for (const i of pendingIndexes) {
        const item = items[i];
        const { id } = item.document;
        const version = versions[id];

        if (version) {
          // upsert with a known version becomes an update (document exists).
          const operation = item.operation === 'upsert' ? 'update' : item.operation;
          sendable.push({
            item: { ...item, operation, ...this.resolveWriteTarget(item, version) },
            originalIndex: i,
          });
        } else {
          // No version. An upsert becomes a create. A write without the date field gets the
          // current time when the lookup confirmed the document is absent, and fails otherwise.
          if (item.operation === 'upsert') {
            const hasDate = typeof item.document[this.deps.dateField] === 'string';
            if (!hasDate && !confirmedMissing.has(id)) {
              preFailed.push({
                id,
                originalIndex: i,
                error: {
                  type: 'illegal_state_exception',
                  reason: `[_doc][${id}]: could not confirm the document is missing`,
                },
              });
            } else {
              const document = hasDate
                ? withTimestamp(item).document
                : { ...item.document, '@timestamp': new Date().toISOString() };
              sendable.push({
                item: { ...item, document, operation: 'create', index: this.deps.dataStreamName },
                originalIndex: i,
              });
            }
          } else {
            preFailed.push({
              id,
              originalIndex: i,
              error: {
                type: 'document_missing_exception',
                reason: `[_doc][${id}]: document missing`,
              },
            });
          }
        }
      }
    }

    return { sendable, preFailed };
  }
}
