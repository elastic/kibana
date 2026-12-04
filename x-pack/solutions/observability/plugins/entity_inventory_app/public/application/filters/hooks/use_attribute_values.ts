/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { TimeRange } from '@kbn/es-query';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../hooks/use_kibana';
import { toAbsoluteTimeRange } from '../../utils/to_absolute_time_range';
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
}

const NO_VALUES: string[] = [];

const sorted = (values: string[]) => [...values].sort();

const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

export const useAttributeValues = ({
  attribute,
  types,
  filters,
  selected,
  timeRange,
}: AttributeValuesParams) => {
  const {
    services: { inventoryApi },
  } = useKibana();

  const { data, error, isError, isFetching, isLoading, isPreviousData } = useQuery({
    queryKey: [
      ...ATTRIBUTE_VALUES_QUERY_KEY,
      {
        attribute,
        types: sorted(types),
        filters: Object.fromEntries(
          Object.entries(filters).map(([name, values]) => [name, sorted(values)])
        ),
        timeRange,
      },
    ],
    queryFn: ({ signal }) => {
      const range = toAbsoluteTimeRange(timeRange);
      if (!range) {
        throw new Error(`Invalid time range: ${timeRange.from} to ${timeRange.to}`);
      }
      return inventoryApi.getFilterValues(
        { attribute, types, filters, selected: [], ...range },
        { signal }
      );
    },
    staleTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
    cacheTime: ATTRIBUTE_VALUES_STALE_TIME_MS,
    retry: false,
    keepPreviousData: true,
  });

  const invalidSelections = useMemo(() => {
    if (
      data === undefined ||
      data.truncated ||
      !data.errors.every(({ kind }) => kind === 'noReadableIndex')
    ) {
      return NO_VALUES;
    }
    const offered = new Set(data.values);
    return selected.filter((value) => !offered.has(value));
  }, [data, selected]);

  return {
    values: isError || data === undefined ? NO_VALUES : data.values,
    invalidSelections,
    isLoading: isFetching && (isLoading || isPreviousData),
    error: isError ? toError(error) : undefined,
  };
};
