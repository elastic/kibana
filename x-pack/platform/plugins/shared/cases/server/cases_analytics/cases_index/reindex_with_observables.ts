/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import type {
  QueryDslQueryContainer,
  SearchHit,
  SortResults,
} from '@elastic/elasticsearch/lib/api/types';
import { groupBy } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import { CASE_SAVED_OBJECT, MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { ObservableKey } from '../../services/observables/types';
import { assertComplete, readStandaloneKeys } from './observable_previews';

const PAGE_SIZE = 50;
const KEEP_ALIVE = '10m';
const MAX_PAGES_PER_RUN = 10;
const RUN_BUDGET_MS = 90_000;
const TARGET_PARAM_BYTES = 5 * 1024 * 1024;
const CASE_OWNER = `${CASE_SAVED_OBJECT}.owner`;
const RAW_ID_PREFIX = `${CASE_SAVED_OBJECT}:`;

interface ReindexOptions {
  esClient: ElasticsearchClient;
  sourceIndex: string;
  destIndex: string;
  sourceQuery: QueryDslQueryContainer;
  scriptId: string;
  signal: AbortSignal;
  cursor?: CaseReindexCursor;
}

export interface CaseReindexCursor {
  pitId: string;
  searchAfter: SortResults;
}

const singleKeyword = (values?: string[]): string | undefined =>
  Array.isArray(values) && values.length === 1 && typeof values[0] === 'string'
    ? values[0]
    : undefined;

const caseFromHit = ({ _id: rawId, fields }: SearchHit<never>) => {
  const space = singleKeyword(fields?.namespaces);
  const owner = singleKeyword(fields?.[CASE_OWNER]);
  // Both SO types are multiple-isolated. Never guess which space an ambiguous hit belongs to.
  if (
    !rawId?.startsWith(RAW_ID_PREFIX) ||
    rawId.length === RAW_ID_PREFIX.length ||
    !space ||
    !owner
  ) {
    throw new Error('Missing case ID or unambiguous scope in case analytics search');
  }
  return { rawId, id: rawId.slice(RAW_ID_PREFIX.length), space, owner };
};

type ScopedCase = ReturnType<typeof caseFromHit>;

function* paramBatches(cases: ScopedCase[], previews: Map<string, ObservableKey[]>) {
  let batch: Record<string, ObservableKey[]> = {};
  let bytes = 0;
  for (const { id, rawId } of cases) {
    const values = previews.get(id) ?? [];
    // Imported values may exceed today's API limit. Keep a single case intact for its script.
    const entryBytes =
      Buffer.byteLength(JSON.stringify(rawId)) + Buffer.byteLength(JSON.stringify(values)) + 2;
    if (bytes && bytes + entryBytes > TARGET_PARAM_BYTES) {
      yield batch;
      batch = {};
      bytes = 0;
    }
    batch[rawId] = values;
    bytes += entryBytes;
  }
  if (bytes) yield batch;
}

const reindexScope = async (options: ReindexOptions, cases: ScopedCase[]) => {
  const { esClient, sourceIndex, sourceQuery, destIndex, scriptId, signal } = options;
  const [{ space, owner }] = cases;
  signal.throwIfAborted();
  const previews = await readStandaloneKeys(
    { esClient, sourceIndex, signal, spaceId: space, owner },
    cases.map(({ id }) => id),
    MAX_OBSERVABLES_PER_CASE
  );
  for (const standaloneById of paramBatches(cases, previews)) {
    signal.throwIfAborted();
    const result = await esClient.reindex(
      {
        source: {
          index: sourceIndex,
          query: {
            bool: {
              // Recheck the live case: it may have moved or left the sync window since the PIT.
              filter: [
                sourceQuery,
                { term: { type: CASE_SAVED_OBJECT } },
                { ids: { values: Object.keys(standaloneById) } },
                { term: { namespaces: space } },
                { term: { [CASE_OWNER]: owner } },
              ],
            },
          },
        },
        dest: { index: destIndex },
        script: { id: scriptId, params: { standaloneById } },
        wait_for_completion: true,
      },
      { signal, meta: true }
    );
    const {
      failures,
      timed_out: timedOut,
      version_conflicts: conflicts,
      total,
      updated,
      created,
      noops,
    } = result.body;
    if (timedOut) throw new esErrors.TimeoutError('Timed out during case analytics reindex');
    if (failures?.length) {
      // Preserve ES's item status so the task runner can retry transient write failures.
      const [{ status, cause }] = failures;
      throw new esErrors.ResponseError({
        ...result,
        statusCode: status,
        body: { error: cause, status },
      });
    }
    // `total` is the live query's match count, not the number of cases we discovered in the PIT.
    if (
      conflicts ||
      ('canceled' in result.body && result.body.canceled) ||
      total !== (updated ?? 0) + (created ?? 0) + (noops ?? 0)
    ) {
      throw new Error('Incomplete case analytics reindex');
    }
  }
};

const pageCursor = (
  hits: Array<SearchHit<never>>,
  previous?: SortResults
): SortResults | undefined => {
  if (hits.length < PAGE_SIZE) return;
  const cursor = hits[hits.length - 1].sort;
  if (!cursor?.length || cursor[0] === previous?.[0]) {
    throw new Error('Missing or repeated cursor in case analytics search');
  }
  return cursor;
};

const reindexSlice = async (options: ReindexOptions): Promise<CaseReindexCursor | undefined> => {
  const { esClient, sourceIndex, destIndex, sourceQuery, signal } = options;
  const resume = options.cursor;
  const deadline = Date.now() + RUN_BUDGET_MS;
  if (!resume) signal.throwIfAborted();
  const openPit = () =>
    esClient.openPointInTime(
      { index: sourceIndex, keep_alive: KEEP_ALIVE, allow_partial_search_results: false },
      { signal }
    );
  const pit = resume ?? (await openPit());
  let pitId = 'pitId' in pit ? pit.pitId : pit.id;
  let searchAfter = resume?.searchAfter;
  let pages = 0;
  let continuation: CaseReindexCursor | undefined;
  const closePit = async (id: string) => {
    const { succeeded } = await esClient.closePointInTime({ id });
    if (!succeeded) throw new Error('Failed to close case analytics PIT');
  };
  try {
    if ('id' in pit) assertComplete('case analytics PIT', pit);
    for (;;) {
      signal.throwIfAborted();
      const readPage = () =>
        esClient.search<never>(
          {
            pit: { id: pitId, keep_alive: KEEP_ALIVE },
            query: { bool: { filter: [sourceQuery, { term: { type: CASE_SAVED_OBJECT } }] } },
            size: PAGE_SIZE,
            sort: ['_shard_doc'],
            search_after: searchAfter,
            _source: false,
            docvalue_fields: ['namespaces', CASE_OWNER],
            track_total_hits: false,
            allow_partial_search_results: false,
          },
          { signal }
        );
      const page = await readPage().catch(async (error) => {
        if (
          !resume ||
          pages ||
          !(error instanceof esErrors.ResponseError) ||
          error.statusCode !== 404
        )
          throw error;
        // A node restart or a long task queue can expire a saved PIT. Never reuse its
        // _shard_doc cursor in a different PIT; replaying the window is idempotent.
        const fresh = await openPit();
        pitId = fresh.id;
        searchAfter = undefined;
        assertComplete('case analytics PIT', fresh);
        return readPage();
      });
      if (page.pit_id) pitId = page.pit_id;
      assertComplete('case analytics search', page);
      const { hits } = page.hits;
      if (!hits.length) break;
      searchAfter = pageCursor(hits, searchAfter);
      const scopes = groupBy(hits.map(caseFromHit), ({ space, owner }) =>
        JSON.stringify([space, owner])
      );
      for (const cases of Object.values(scopes)) await reindexScope(options, cases);
      pages++;
      if (!searchAfter) break;
      if (pages >= MAX_PAGES_PER_RUN || Date.now() >= deadline) {
        continuation = { pitId, searchAfter };
        break;
      }
    }
    if (pages) {
      signal.throwIfAborted();
      assertComplete(
        'case analytics refresh',
        await esClient.indices.refresh({ index: destIndex }, { signal })
      );
    }
    signal.throwIfAborted();
  } catch (error) {
    // A close failure must not mask a retryable ES error or cancellation. The keep-alive bounds leaks.
    await closePit(pitId).catch(() => undefined);
    throw error;
  }
  if (!continuation) await closePit(pitId);
  return continuation;
};

/** Reindexes the whole window, or one task slice when the caller provides a cursor slot. */
export function reindexCasesWithObservables<T extends ReindexOptions>(
  options: T
): Promise<'cursor' extends keyof T ? CaseReindexCursor | undefined : void>;
export async function reindexCasesWithObservables(
  options: ReindexOptions
): Promise<CaseReindexCursor | void> {
  let cursor = await reindexSlice(options);
  if ('cursor' in options) return cursor;
  while (cursor) cursor = await reindexSlice({ ...options, cursor });
}
