/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';
import type { ContentListItem, DataSourceConfig, FindItemsParams } from '@kbn/content-list';
import type {
  InvestigationSummary,
  InvestigationsSortField,
  ListInvestigationsResponse,
} from '@kbn/agentic-investigations-plugin/common';
import { useQuery } from '@kbn/react-query';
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

export const toListInvestigationsQuery = ({
  searchQuery,
  sort,
  page,
}: Omit<FindItemsParams, 'signal'>) => {
  const sortField = sort && SORT_FIELDS[sort.field];
  return {
    page: page.index + 1,
    per_page: page.size,
    sort_field: sortField ?? INVESTIGATIONS_TABLE_DEFAULT_SORT.field,
    sort_order: sortField ? sort.direction : INVESTIGATIONS_TABLE_DEFAULT_SORT.direction,
    ...(searchQuery.trim() ? { query: searchQuery.trim() } : {}),
  };
};

const toTableItem = (investigation: InvestigationSummary): InvestigationTableItem => ({
  id: investigation.id,
  title: investigation.title,
  description: investigation.metadata.summary,
  updatedAt: new Date(investigation.updated_at),
  investigation,
});

export const useInvestigationsTableDataSource = (): DataSourceConfig => {
  const { http } = useKibana().services;

  return useMemo(
    () => ({
      findItems: async ({ signal, ...params }) => {
        const response = await http.get<ListInvestigationsResponse>(SHARED_INVESTIGATIONS_URL, {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          query: toListInvestigationsQuery(params),
          signal,
        });
        return {
          items: response.results.map(toTableItem),
          total: response.pagination.total,
        };
      },
    }),
    [http]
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
