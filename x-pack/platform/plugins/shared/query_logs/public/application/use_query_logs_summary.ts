/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core/public';
import { API_BASE_PATH } from '../../common/constants';
import type { QueryLogsSummary, SummaryRequest } from '../../common/types';

type RequestStatus = 'loading' | 'success' | 'error';

export const useQueryLogsSummary = (http: HttpStart, query: SummaryRequest) => {
  const [result, setResult] = useState<{ query: SummaryRequest; summary: QueryLogsSummary }>();
  const [status, setStatus] = useState<RequestStatus>('loading');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('loading');
    http.get<QueryLogsSummary>(`${API_BASE_PATH}/summary`, { query: { ...query }, signal }).then(
      (summary) => {
        if (!signal.aborted) {
          setResult({ query, summary });
          setStatus('success');
        }
      },
      () => {
        if (!signal.aborted) {
          setStatus('error');
        }
      }
    );
    return () => controller.abort();
  }, [http, query]);

  // Keep previous results on refresh, but never under a different scope.
  const summary =
    result?.query.range === query.range &&
    result.query.clusterUuid === query.clusterUuid &&
    result.query.includeBackground === query.includeBackground
      ? result.summary
      : undefined;

  return { status, summary, clusters: result?.summary.clusters ?? [] };
};
