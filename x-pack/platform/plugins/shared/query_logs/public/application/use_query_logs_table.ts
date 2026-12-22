/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core/public';
import { API_BASE_PATH } from '../../common/constants';
import type {
  QueriesRequest,
  QueryLogRow,
  QueryLogSource,
  SummaryRequest,
} from '../../common/types';

interface Tables {
  queries: { request: QueriesRequest; row: QueryLogRow };
  sources: { request: SummaryRequest; row: QueryLogSource };
}

export const useQueryLogsTable = <T extends keyof Tables>(
  http: HttpStart,
  table: T,
  query: Tables[T]['request']
) => {
  const [result, setResult] = useState<{
    query: Tables[T]['request'];
    rows?: Array<Tables[T]['row']>;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    http
      .get<Array<Tables[T]['row']>>(`${API_BASE_PATH}/${encodeURIComponent(table)}`, {
        query: { ...query },
        signal,
      })
      .then(
        (rows) => {
          if (!signal.aborted) {
            setResult({ query, rows });
          }
        },
        () => {
          if (!signal.aborted) {
            setResult({ query });
          }
        }
      );
    return () => controller.abort();
  }, [http, table, query]);

  // Never show rows that belong to different filters, sorting or scope.
  const isLoading = result?.query !== query;
  const rows = isLoading ? undefined : result?.rows;
  return { rows: rows ?? [], isLoading, hasError: !isLoading && !rows };
};
