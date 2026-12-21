/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core-http-browser';
import { calculateBounds } from '@kbn/data-plugin/common';
import type { AggregateQuery, Filter, Query, TimeRange, ProjectRouting } from '@kbn/es-query';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { ISearchMethods } from '@kbn/search-types';
import { getESQLTimeField } from '@kbn/esql-utils';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { RequestAdapter } from '@kbn/inspector-plugin/common';

export type EsqlDataResult = ESQLSearchResponse;

export interface FetchEsqlOptions {
  isApproximate?: boolean;
  projectRouting?: ProjectRouting;
  query?: Query | AggregateQuery;
  filters?: Filter[];
  esqlVariables?: ESQLControlVariable[];
  /** Records the request so the panel's Inspect action can show it. */
  requestAdapter?: RequestAdapter;
  /** Leaves the adapter's earlier requests in place, for a caller that fetches several queries at once. */
  keepRequests?: boolean;
  /** Names the request in the Inspect action, to tell it from the others when several are fetched at once. */
  requestTitle?: string;
  /** The dashboard's search session, so the request can be sent to the background and restored. */
  searchSessionId?: string;
  /** Resolves relative time ranges, so a restored session sends the same request as the first run. */
  now?: Date;
}

const INSPECTOR_REQUEST_TITLE = i18n.translate('xpack.customContent.inspector.requestTitle', {
  defaultMessage: 'Data',
});

const INSPECTOR_REQUEST_DESCRIPTION = i18n.translate(
  'xpack.customContent.inspector.requestDescription',
  {
    defaultMessage: 'This request queries Elasticsearch to fetch the data for the custom panel.',
  }
);

// A range that doesn't parse, e.g. a bad unit in the URL, is dropped rather than sent to Elasticsearch.
const toAbsoluteTimeRange = (
  timeRange: TimeRange,
  now: Date | undefined
): TimeRange | undefined => {
  const { min, max } = calculateBounds(timeRange, { forceNow: now });
  return min?.isValid() && max?.isValid()
    ? { from: min.toISOString(), to: max.toISOString() }
    : undefined;
};

// Without the field caps there is no time field, and the range only fills `?_tstart` and `?_tend`.
const getTimeField = async (query: string, http: HttpStart): Promise<string | undefined> => {
  try {
    return (await getESQLTimeField({ query, http })) ?? undefined;
  } catch {
    return undefined;
  }
};

export async function fetchEsqlData(
  search: Pick<ISearchMethods, 'esql'>,
  http: HttpStart,
  esqlQuery: string,
  timeRange: TimeRange | undefined,
  signal: AbortSignal,
  options?: FetchEsqlOptions
): Promise<EsqlDataResult> {
  const {
    isApproximate,
    projectRouting,
    query,
    filters,
    esqlVariables,
    requestAdapter,
    keepRequests,
    requestTitle = INSPECTOR_REQUEST_TITLE,
    searchSessionId,
    now,
  } = options ?? {};
  const absoluteTimeRange = timeRange && toAbsoluteTimeRange(timeRange, now);

  // One request per fetch, so the Requests view shows the latest query instead of a growing list.
  // A superseded fetch is dropped by the newer fetch's reset, so it never leaves a stale entry.
  if (!keepRequests) requestAdapter?.reset();

  const timeField = absoluteTimeRange && (await getTimeField(esqlQuery, http));
  const { rawResponse } = await search.esql(
    {
      query: esqlQuery,
      ...(isApproximate !== undefined ? { approximation: isApproximate } : {}),
      ...(projectRouting !== undefined ? { projectRouting } : {}),
      // The search applies the filters and the KQL query as DSL, ES|QL pills at the end of the query,
      // and the time range to the query's time field, as it does for Discover and Lens.
      kibanaQueryContext: {
        timeRange: absoluteTimeRange,
        timeField,
        kibanaFilters: filters,
        kqlQuery: query,
        esqlVariables,
      },
    },
    {
      abortSignal: signal,
      ...(searchSessionId ? { sessionId: searchSessionId } : {}),
      ...(requestAdapter
        ? {
            inspector: {
              adapter: requestAdapter,
              title: requestTitle,
              description: INSPECTOR_REQUEST_DESCRIPTION,
            },
          }
        : {}),
    }
  );

  return rawResponse;
}
