/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import { withExecutionIoIds } from './with_execution_io_ids';
import type {
  GetExecutionByIdsItem,
  GetExecutionsByIdsOptions,
  GetExecutionsByIdsResponse,
} from '../types';

export interface GetExecutionsByIdsParams<TExecution extends { id: string }> {
  esClient: ElasticsearchClient;
  ids: string[];
  defaultIndex: string;
  options?: GetExecutionsByIdsOptions<TExecution>;
  logger: Logger;
  /** Step documents derive inputId and outputId from their id. Workflow documents do not. */
  stampExecutionIoIds?: boolean;
}

export const getExecutionsByIds = async <TExecution extends { id: string }>({
  esClient,
  ids,
  defaultIndex,
  options,
  logger,
  stampExecutionIoIds = false,
}: GetExecutionsByIdsParams<TExecution>): Promise<GetExecutionsByIdsResponse<TExecution>> => {
  if (ids.length === 0) {
    return {
      items: [],
      missing: [],
    };
  }

  const { sourceIncludes, sourceExcludes } = options ?? {};

  const sourceFilter =
    sourceIncludes?.length || sourceExcludes?.length
      ? {
          _source: {
            ...(sourceIncludes?.length ? { includes: sourceIncludes } : {}),
            ...(sourceExcludes?.length ? { excludes: sourceExcludes } : {}),
          },
        }
      : {};

  const docs = ids.map((id) => ({ _index: defaultIndex, _id: id, ...sourceFilter }));
  const response = await esClient.mget<TExecution>({ docs });

  const items: GetExecutionByIdsItem<TExecution>[] = [];
  const missing: string[] = [];

  for (const doc of response.docs) {
    if ('error' in doc && doc.error) {
      const errorCause = typeof doc.error === 'object' ? doc.error : undefined;
      // Treat missing index as not-found so multi-index readers can check fallback indexes;
      // propagate all other per-document storage errors (e.g. unavailable_shards_exception).
      if (errorCause?.type === 'index_not_found_exception') {
        missing.push(doc._id);
      } else {
        throw new Error(
          `Failed to read execution ${doc._id} from ${doc._index}: ${
            errorCause?.reason ?? errorCause?.type ?? String(doc.error)
          }`
        );
      }
    } else if ('found' in doc && doc.found && doc._source && doc._id) {
      // `_source.includes` can omit `id`; callers key the result by document.id.
      const source = {
        ...doc._source,
        id: doc._id,
      } as TExecution;
      const document = stampExecutionIoIds ? withExecutionIoIds(source) : source;
      items.push({
        document,
        index: doc._index,
        seqNo: doc._seq_no,
        primaryTerm: doc._primary_term,
      });
    } else {
      missing.push(doc._id);
    }
  }

  return {
    items,
    missing,
  };
};
