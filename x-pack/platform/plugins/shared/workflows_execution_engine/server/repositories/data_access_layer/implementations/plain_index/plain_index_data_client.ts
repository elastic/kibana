/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import { sharedBulk } from '../../lib/bulk/shared_bulk';
import { getExecutionsByIds } from '../../lib/get_executions_by_ids';
import { incompleteReadError, searchCompleted } from '../../lib/read_completeness';
import { attachExecutionIoIdsToHits, withExecutionIoIds } from '../../lib/with_execution_io_ids';
import type {
  BulkRequestOptions,
  BulkResponse,
  DataClient,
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

export interface PlainIndexDataClientDeps {
  esClient: ElasticsearchClient;
  indexName: string;
  /** Data streams (or other indexes) included in reads. Writes stay on `indexName`. */
  additionalIndexesToQuery?: string[];
  logger: Logger;
  /** Step documents derive inputId and outputId from their id. Workflow documents do not. */
  stampExecutionIoIds?: boolean;
}

export class PlainIndexDataClient<
  TExecution extends { id: string },
> implements DataClient<TExecution> {
  private readonly additionalIndexesToQuery: string[];

  constructor(private readonly deps: PlainIndexDataClientDeps) {
    this.additionalIndexesToQuery = deps.additionalIndexesToQuery ?? [];
  }

  public async search(
    request: ExecutionsSearchRequest
  ): Promise<estypes.SearchResponse<TExecution>> {
    const response =
      this.additionalIndexesToQuery.length === 0
        ? await this.deps.esClient.search<TExecution>({
            ...request,
            index: this.deps.indexName,
          })
        : await this.deps.esClient.search<TExecution>({
            ...request,
            index: [this.deps.indexName, ...this.additionalIndexesToQuery],
            ignore_unavailable: true,
            allow_no_indices: true,
            query: this.excludeDeleted(request.query),
          });
    return this.deps.stampExecutionIoIds ? attachExecutionIoIdsToHits(response) : response;
  }

  public async count(request: ExecutionsCountRequest): Promise<estypes.CountResponse> {
    if (this.additionalIndexesToQuery.length === 0) {
      return this.deps.esClient.count({
        ...request,
        index: this.deps.indexName,
      });
    }

    return this.deps.esClient.count({
      ...request,
      index: [this.deps.indexName, ...this.additionalIndexesToQuery],
      ignore_unavailable: true,
      allow_no_indices: true,
      query: this.excludeDeleted(request.query),
    });
  }

  public async getByIds(
    ids: string[],
    options?: GetExecutionsByIdsOptions<TExecution>
  ): Promise<GetExecutionsByIdsResponse<TExecution>> {
    const primary = await getExecutionsByIds({
      esClient: this.deps.esClient,
      ids,
      defaultIndex: this.deps.indexName,
      options,
      logger: this.deps.logger,
      stampExecutionIoIds: this.deps.stampExecutionIoIds,
    });
    if (this.additionalIndexesToQuery.length === 0 || primary.missing.length === 0) {
      return primary;
    }

    // mget cannot target a data stream, so misses fall back to search.
    const searchResponse = await this.deps.esClient.search<TExecution>({
      index: this.additionalIndexesToQuery,
      ignore_unavailable: true,
      allow_no_indices: true,
      query: this.excludeDeleted({ ids: { values: primary.missing } }),
      size: primary.missing.length,
      seq_no_primary_term: true,
      ...(options?.sourceIncludes?.length ? { _source_includes: options.sourceIncludes } : {}),
      ...(options?.sourceExcludes?.length ? { _source_excludes: options.sourceExcludes } : {}),
    });

    if (!searchCompleted(searchResponse)) {
      throw incompleteReadError(primary.missing);
    }

    const items: Array<GetExecutionByIdsItem<TExecution>> = [...primary.items];
    const foundIds = new Set(items.map(({ document }) => document.id));
    for (const hit of searchResponse.hits.hits) {
      if (hit._id && hit._source && !isSoftDeleted(hit._source) && !foundIds.has(hit._id)) {
        foundIds.add(hit._id);
        const document = { ...hit._source, id: hit._id } as TExecution;
        items.push({
          document: this.deps.stampExecutionIoIds ? withExecutionIoIds(document) : document,
          index: hit._index ?? '',
          seqNo: hit._seq_no,
          primaryTerm: hit._primary_term,
        });
      }
    }

    return {
      items,
      missing: ids.filter((id) => !foundIds.has(id)),
    };
  }

  public async bulk(request: BulkRequestOptions<TExecution>): Promise<BulkResponse> {
    return sharedBulk({
      esClient: this.deps.esClient,
      request: {
        ...request,
        items: request.items.map((item) =>
          isBulkUpdaterItem(item) ? item : { ...item, index: this.deps.indexName }
        ),
      },
      logger: this.deps.logger,
      fallbackIndexes: [this.deps.indexName],
    });
  }

  public async deleteByQuery(
    request: ExecutionsDeleteByQueryRequest
  ): Promise<estypes.DeleteByQueryResponse> {
    return this.deps.esClient.deleteByQuery({
      ...request,
      index: this.deps.indexName,
    });
  }

  public async refresh(): Promise<void> {
    await this.deps.esClient.indices.refresh({ index: this.deps.indexName });
  }

  /** Data-stream tombstones stay hidden. Docs without `deleted` still match. */
  private excludeDeleted(query?: estypes.QueryDslQueryContainer): estypes.QueryDslQueryContainer {
    return {
      bool: {
        ...(query ? { must: [query] } : {}),
        must_not: [{ term: { deleted: true } }],
      },
    };
  }
}
