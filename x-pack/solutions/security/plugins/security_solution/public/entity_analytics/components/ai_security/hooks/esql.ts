/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import { lastValueFrom } from 'rxjs';
import type { estypes } from '@elastic/elasticsearch';
import type { IKibanaSearchRequest, IKibanaSearchResponse } from '@kbn/search-types';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { esqlResponseToRecords } from '../../../../common/utils/esql';
import {
  buildExecutionContext,
  EA_EXECUTION_CONTEXT_NAMES,
} from '../../../../common/utils/execution_context';
import { runEsqlQuery } from '../../home/queries/run_esql_query';
import { getEndpointProcessIndex } from '../constants';
import { firstString, toStringArray } from '../utils';

export type SearchService = DataPublicPluginStart['search'];
export type EsqlRecord = Record<string, unknown>;

const context = (id: string) =>
  buildExecutionContext(EA_EXECUTION_CONTEXT_NAMES.ENTITY_DETAILS_FLYOUT, `ai_agents_${id}`);

export const esqlRecords = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<EsqlRecord[]> =>
  esqlResponseToRecords<EsqlRecord>(await runEsqlQuery(search, query, `ai_agents_${id}`, signal));

/** A space with no alerts yet has no alerts alias, which ES|QL reports as an unknown index. */
export const isMissingIndexError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : '';
  const attributes =
    typeof error === 'object' && error !== null && 'attributes' in error
      ? JSON.stringify(error.attributes)
      : '';
  return /Unknown index|index_not_found/.test(`${message} ${attributes}`);
};

/**
 * Runs a query whose source may be missing. A missing index reads as no data, any other failure
 * as "couldn't read" for that layer.
 */
export const optionalRecords = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<{ records: EsqlRecord[]; failed: boolean }> => {
  try {
    return { records: await esqlRecords(search, query, id, signal), failed: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { records: [], failed: !isMissingIndexError(error) };
  }
};

/** Reads a namespace's data stream, which may not exist yet. Any other failure still throws. */
export const recordsIfIndexExists = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<EsqlRecord[]> => {
  try {
    return await esqlRecords(search, query, id, signal);
  } catch (error) {
    if (!signal?.aborted && isMissingIndexError(error)) return [];
    throw error;
  }
};

type ArgsRequest = IKibanaSearchRequest<estypes.SearchRequest>;
type ArgsResponse = IKibanaSearchResponse<estypes.SearchResponse<EsqlRecord>>;

/** Ordered `process.args` from `_source`. ES|QL returns keyword arrays sorted, which loses the prompt. */
export const fetchOrderedArgs = async (
  search: SearchService,
  namespace: string,
  documentIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, string[]>> => {
  if (documentIds.length === 0) return new Map();
  const response = await lastValueFrom(
    search.search<ArgsRequest, ArgsResponse>(
      {
        params: {
          index: getEndpointProcessIndex(namespace),
          ignore_unavailable: true,
          size: documentIds.length,
          query: { ids: { values: [...documentIds] } },
          _source: ['process.entity_id', 'process.args'],
        },
      },
      { abortSignal: signal, executionContext: context('root_args') }
    )
  );
  return new Map(
    response.rawResponse.hits.hits.flatMap((hit) => {
      const entityId = firstString(get(hit._source, 'process.entity_id'));
      return entityId ? [[entityId, toStringArray(get(hit._source, 'process.args'))] as const] : [];
    })
  );
};
