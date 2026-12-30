/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { TimeRange } from '@kbn/es-query';
import type { QueryFunctionContext } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import { getEsQueryConfig } from '@kbn/data-service';
import { useKibana } from '../../../hooks/use_kibana';
import { toAbsoluteTimeRange } from '../../utils/to_absolute_time_range';
import { buildDocumentFilter } from '../../utils/build_document_filter';
import type { BuildDocumentFilterParams } from '../../utils/build_document_filter';
import { normalizeSearchBarQuery } from '../../utils/normalize_search_bar_query';
import {
  ATTRIBUTE_VALUES_QUERY_KEY,
  ATTRIBUTE_VALUES_STALE_TIME_MS,
} from '../utils/attribute_values_cache';

export interface AttributeValuesParams {
  attribute: string;
  types: string[];
  filters: Record<string, string[]>;
  selected: string[];
  timeRange: TimeRange;
  search?: string;
  searchBar?: Pick<BuildDocumentFilterParams, 'query' | 'filters'>;
}

const NO_VALUES: string[] = [];

const sorted = (values: string[]) => [...values].sort();

const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

const CACHE_OPTIONS = {
  staleTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
  cacheTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
  retry: false,
  keepPreviousData: true,
};

export const useAttributeValues = ({
  attribute,
  types,
  filters,
  selected,
  timeRange,
  search = '',
  searchBar,
}: AttributeValuesParams) => {
  const {
    services: { inventoryApi, uiSettings },
  } = useKibana();

  const searchText = search.trim().toLowerCase();
  const documentFilter = useMemo(
    () =>
      buildDocumentFilter({
        query: normalizeSearchBarQuery(searchBar?.query),
        filters: searchBar?.filters,
        esQueryConfig: getEsQueryConfig(uiSettings),
      }),
    [searchBar, uiSettings]
  );

  const valuesQuery = (text: string) => ({
    queryKey: [
      ...ATTRIBUTE_VALUES_QUERY_KEY,
      {
        attribute,
        types: sorted(types),
        filters: Object.fromEntries(
          Object.entries(filters).map(([name, values]) => [name, sorted(values)])
        ),
        timeRange,
        search: text,
        documentFilter: documentFilter ?? null,
      },
    ],
    queryFn: ({ signal }: QueryFunctionContext) => {
      const range = toAbsoluteTimeRange(timeRange);
      if (!range) {
        throw new Error(`Invalid time range: ${timeRange.from} to ${timeRange.to}`);
      }
      return inventoryApi.getFilterValues(
        {
          attribute,
          types,
          filters,
          selected: [],
          ...(text ? { search: text } : {}),
          ...(documentFilter ? { documentFilter } : {}),
          ...range,
        },
        { signal }
      );
    },
    ...CACHE_OPTIONS,
  });

  const base = useQuery(valuesQuery(''));

  const canSearchOnServer = base.data?.truncated === true;
  const isSearchingOnServer = canSearchOnServer && searchText !== '';
  const searched = useQuery({ ...valuesQuery(searchText), enabled: isSearchingOnServer });

  const active = isSearchingOnServer ? searched : base;
  const data = isSearchingOnServer ? (searched.data ?? base.data) : base.data;

  const invalidSelections = useMemo(() => {
    if (
      isSearchingOnServer ||
      data === undefined ||
      data.truncated ||
      !data.errors.every(({ kind }) => kind === 'noReadableIndex')
    ) {
      return NO_VALUES;
    }
    const offered = new Set(data.values);
    return selected.filter((value) => !offered.has(value));
  }, [data, selected, isSearchingOnServer]);

  return {
    values: active.isError || data === undefined ? NO_VALUES : data.values,
    invalidSelections,
    isLoading: active.isFetching && (active.isLoading || active.isPreviousData),
    error: active.isError ? toError(active.error) : undefined,
    canSearchOnServer,
    isTruncated: data?.truncated === true,
    totalValues: base.data?.values.length,
    isTotalExact: base.data !== undefined && !base.data.truncated,
  };
};
