/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import dateMath from '@kbn/datemath';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import type { ISearchGeneric } from '@kbn/search-types';
import type { ProjectRouting, TimeRange } from '@kbn/es-query';
import { esFieldTypeToKibanaFieldType } from '@kbn/field-types';
import type { ESQLColumn, ESQLSearchResponse, ESQLSearchParams } from '@kbn/es-types';
import { lastValueFrom } from 'rxjs';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { getESQLQueryVariables } from './query_parsing_helpers';
import { hasNamedParam } from './has_named_param';
import { getGeoPrecisionParams, type GeoPrecisionParams } from './geo_precision_params';
import { getColumnsFromDescribeResponse } from './get_columns_from_describe';

export const hasStartEndParams = (query: string) =>
  hasNamedParam(query, '_tstart') || hasNamedParam(query, '_tend');

export const getStartEndParams = (query: string, time?: TimeRange) => {
  const startNamedParams = hasNamedParam(query, '_tstart');
  const endNamedParams = hasNamedParam(query, '_tend');
  if (time && (startNamedParams || endNamedParams)) {
    const timeParams = {
      start: startNamedParams ? dateMath.parse(time.from)?.toISOString() : undefined,
      end: endNamedParams ? dateMath.parse(time.to, { roundUp: true })?.toISOString() : undefined,
    };
    const namedParams = [];
    if (timeParams?.start) {
      namedParams.push({ _tstart: timeParams.start });
    }
    if (timeParams?.end) {
      namedParams.push({ _tend: timeParams.end });
    }
    return namedParams;
  }
  return [];
};

export const getNamedParams = (
  query: string,
  timeRange?: TimeRange,
  variables?: ESQLControlVariable[],
  geoPrecision?: GeoPrecisionParams
) => {
  const namedParams: ESQLSearchParams['params'] = [
    ...getStartEndParams(query, timeRange),
    ...(geoPrecision
      ? getGeoPrecisionParams(query, geoPrecision.zoom, geoPrecision.resolution)
      : []),
  ];
  if (variables?.length) {
    const usedVariables = new Set(getESQLQueryVariables(query));
    variables
      .filter(({ key }) => usedVariables.has(key))
      .forEach(({ key, value }) => {
        namedParams.push({ [key]: value });
      });
  }
  return namedParams;
};

export function formatESQLColumns(columns: ESQLColumn[]): DatatableColumn[] {
  return columns.map(({ name, type, _meta }) => {
    const kibanaType = esFieldTypeToKibanaFieldType(type);
    return {
      id: name,
      name,
      meta: {
        type: kibanaType,
        esType: type,
        ...(_meta !== undefined && { esMeta: _meta }),
      },
    } as DatatableColumn;
  });
}

/**
 * Returns the columns of a query as the `_query` endpoint reports them, read with `DESCRIBE` so no data is
 * read. Based on the search api from the data plugin.
 */
export async function getESQLQueryColumnsRaw({
  esqlQuery,
  search,
  signal,
  filter,
  timeRange,
  variables,
  includeColumnMetadata,
  projectRouting,
}: {
  esqlQuery: string;
  search: ISearchGeneric;
  signal?: AbortSignal;
  filter?: unknown;
  timeRange?: TimeRange;
  variables?: ESQLControlVariable[];
  includeColumnMetadata?: boolean;
  projectRouting?: ProjectRouting;
}): Promise<ESQLColumn[]> {
  try {
    // No data is read, so any valid precision works.
    const namedParams = getNamedParams(esqlQuery, timeRange, variables, { zoom: 0 });
    const response = await lastValueFrom(
      search(
        {
          params: {
            ...(filter ? { filter } : {}),
            // On a line of its own, as the query may end with a line comment.
            query: `${esqlQuery}\n| DESCRIBE`,
            ...(namedParams.length ? { params: namedParams } : {}),
          },
        },
        {
          abortSignal: signal,
          strategy: 'esql_async',
          ...(projectRouting !== undefined ? { projectRouting } : {}),
        }
      )
    );

    const columns = getColumnsFromDescribeResponse(
      response.rawResponse as unknown as ESQLSearchResponse
    );
    return includeColumnMetadata ? columns : columns.map(({ _meta, ...column }) => column);
  } catch (error) {
    throw new Error(
      i18n.translate('esqlUtils.columnsErrorMsg', {
        defaultMessage: 'Unable to load columns. {errorMessage}',
        values: { errorMessage: error.message },
      })
    );
  }
}

// Returns the columns with the kibana format
// Based on the search api from the data plugin
export async function getESQLQueryColumns({
  esqlQuery,
  search,
  signal,
  filter,
  timeRange,
  variables,
  includeColumnMetadata,
  projectRouting,
}: {
  esqlQuery: string;
  search: ISearchGeneric;
  signal?: AbortSignal;
  filter?: unknown;
  timeRange?: TimeRange;
  variables?: ESQLControlVariable[];
  includeColumnMetadata?: boolean;
  projectRouting?: ProjectRouting;
}): Promise<DatatableColumn[]> {
  try {
    const rawColumns = await getESQLQueryColumnsRaw({
      esqlQuery,
      search,
      filter,
      signal,
      timeRange,
      variables,
      includeColumnMetadata,
      projectRouting,
    });
    const columns = formatESQLColumns(rawColumns) ?? [];
    return columns;
  } catch (error) {
    throw new Error(
      i18n.translate('esqlUtils.columnsErrorMsg', {
        defaultMessage: 'Unable to load columns. {errorMessage}',
        values: { errorMessage: error.message },
      })
    );
  }
}
