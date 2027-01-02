/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';
import type { ContentListItem, DataSourceConfig, FindItemsParams } from '@kbn/content-list';
import type { ActiveFilters } from '@kbn/content-list-provider';
import type {
  InvestigationSummary,
  InvestigationsSortField,
  ListInvestigationsResponse,
} from '@kbn/agentic-investigations-plugin/common';
import { useQuery } from '@kbn/react-query';
import useLatest from 'react-use/lib/useLatest';
import { useKibana } from '../../hooks/use_kibana';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_URL,
} from './shared_investigations_api';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';

export const INVESTIGATIONS_TABLE_QUERY_KEY = [
  ...NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
  'table',
] as const;

export const INVESTIGATIONS_TABLE_DEFAULT_SORT = {
  field: 'updated_at',
  direction: 'desc',
} as const;

const SORT_FIELDS: Record<string, InvestigationsSortField> = {
  title: 'title',
  severity: 'severity',
  created_at: 'created_at',
  updated_at: 'updated_at',
};

export type InvestigationTableItem = ContentListItem<{ investigation: InvestigationSummary }>;

export const isInvestigationTableItem = (item: ContentListItem): item is InvestigationTableItem =>
  'investigation' in item;

export const STATUS_FILTER_ID = 'status';
export const ENTITY_FILTER_ID = 'entity';
export const SEVERITY_FILTER_ID = 'severity';
export const ASSIGNEE_FILTER_ID = 'assignee';
export const UNASSIGNED_FILTER_VALUE = 'none';

export const getIncludedValues = (filters: ActiveFilters, filterId: string): string[] => {
  const value = filters[filterId];
  return value != null && typeof value === 'object' && 'include' in value
    ? (value.include ?? [])
    : [];
};

const toFilterParams = (filters: ActiveFilters) =>
  Object.fromEntries(
    [STATUS_FILTER_ID, ENTITY_FILTER_ID, SEVERITY_FILTER_ID, ASSIGNEE_FILTER_ID]
      .map((filterId) => [filterId, getIncludedValues(filters, filterId)] as const)
      .filter(([, values]) => values.length > 0)
  );

export interface CreatedWindow {
  createdAfter?: string;
  createdBefore?: string;
}

export const toListInvestigationsQuery = (
  { searchQuery, filters, sort, page }: Omit<FindItemsParams, 'signal'>,
  { createdAfter, createdBefore }: CreatedWindow
) => {
  const sortField = sort && SORT_FIELDS[sort.field];
  return {
    page: page.index + 1,
    per_page: page.size,
    sort_field: sortField ?? INVESTIGATIONS_TABLE_DEFAULT_SORT.field,
    sort_order: sortField ? sort.direction : INVESTIGATIONS_TABLE_DEFAULT_SORT.direction,
    ...(searchQuery.trim() ? { query: searchQuery.trim() } : {}),
    ...toFilterParams(filters),
    ...(createdAfter ? { created_after: createdAfter } : {}),
    ...(createdBefore ? { created_before: createdBefore } : {}),
  };
};

const toTableItem = (investigation: InvestigationSummary): InvestigationTableItem => ({
  id: investigation.id,
  title: investigation.title,
  description: investigation.metadata.summary,
  updatedAt: new Date(investigation.updated_at),
  investigation,
});

export const useInvestigationsTableDataSource = (
  createdWindow: CreatedWindow
): DataSourceConfig => {
  const { http } = useKibana().services;
  // Content List applies a new `findItems` in an effect that runs after the table refetches on a
  // window change, so `findItems` reads the window from a ref.
  const latestWindow = useLatest(createdWindow);

  return useMemo(
    () => ({
      findItems: async ({ signal, ...params }) => {
        const response = await http.get<ListInvestigationsResponse>(SHARED_INVESTIGATIONS_URL, {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          query: toListInvestigationsQuery(params, latestWindow.current),
          signal,
        });
        return {
          items: response.results.map(toTableItem),
          total: response.pagination.total,
        };
      },
    }),
    [http, latestWindow]
  );
};

/**
 * Content List keeps its items in its own query client. This query lives in the app's client
 * under the Nightshift investigations key, so invalidating that key calls `refetch`.
 */
export const useRefetchOnInvestigationsInvalidate = (refetch: () => void) => {
  const { data: invalidatedAt } = useQuery({
    queryKey: INVESTIGATIONS_TABLE_QUERY_KEY,
    queryFn: () => Date.now(),
    staleTime: Infinity,
  });
  const seenAt = useRef(invalidatedAt);
  useEffect(() => {
    if (seenAt.current !== undefined && seenAt.current !== invalidatedAt) {
      refetch();
    }
    seenAt.current = invalidatedAt;
  }, [invalidatedAt, refetch]);
};
