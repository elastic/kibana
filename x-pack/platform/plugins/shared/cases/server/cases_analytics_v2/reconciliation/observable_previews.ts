/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { CASE_INDEX_NAME } from '../constants';
import type { CasesAnalyticsV2WriterContract } from '../writer';
import { NO_STANDALONE_PREVIEW } from '../writer/prepare_case_writes';
import { RECONCILIATION_PAGE_SIZE } from './constants';

/** Rechecks one page of published standalone previews independently of parent timestamps. */
export const reconcileObservablePreviews = async (
  es: ElasticsearchClient,
  writer: CasesAnalyticsV2WriterContract,
  after: string | undefined,
  signal: AbortSignal
): Promise<string | undefined> => {
  const page = await es.search<{ space_id: string }>(
    {
      index: CASE_INDEX_NAME,
      size: RECONCILIATION_PAGE_SIZE,
      _source: ['space_id'],
      sort: [{ 'case.id': 'asc' }],
      ...(after && { search_after: [after] }),
      track_total_hits: false,
      allow_partial_search_results: false,
      // Include old documents without a fingerprint once. Embedded-only cases then leave
      // the rotation; a standalone deletion may have removed the very last child to scan.
      query: {
        bool: {
          filter: { exists: { field: 'case.id' } },
          must_not: { term: { observable_preview_hash: NO_STANDALONE_PREVIEW } },
        },
      },
    },
    { signal }
  );
  if (page.timed_out || page._shards.failed || !page._shards.total)
    throw new Error('Incomplete standalone preview reconciliation search');
  const hits = page.hits.hits;
  if (!hits.length) return;
  const lastId = hits[hits.length - 1].sort?.[0];
  if (typeof lastId !== 'string')
    throw new Error('Missing case ID in standalone preview reconciliation');
  const cases = hits.map(({ _id, _source }) => {
    if (!_id || !_source?.space_id)
      throw new Error('Missing case ID or space in standalone preview reconciliation');
    return { id: _id, namespaces: [_source.space_id] };
  });
  await writer.bulkUpsertCasesAwait(cases, { onlyChangedPreviews: true });
  return hits.length === RECONCILIATION_PAGE_SIZE ? lastId : undefined;
};
