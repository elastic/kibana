/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import { blocksConfirmedMiss, incompleteReadError } from './read_completeness';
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
  const itemDocIds = new Set<string>();

  for (const doc of response.docs) {
    if ('found' in doc && doc.found && doc._source && doc._id) {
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
      itemDocIds.add(doc._id);
    }
  }

  // A missing index is absence; any other error is not.
  const absentIfMissing = new Set([defaultIndex]);
  const unreadable = response.docs.filter(
    (doc) => !('found' in doc) && blocksConfirmedMiss(doc, absentIfMissing)
  );
  if (unreadable.length > 0) {
    throw incompleteReadError(unreadable.map((doc) => doc._id));
  }

  return {
    items,
    missing: response.docs.filter((doc) => !itemDocIds.has(doc._id)).map((doc) => doc._id),
  };
};
